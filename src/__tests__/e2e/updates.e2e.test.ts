import { execa } from "execa";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
import { type RegpickLockfile } from "@/execution/lockfile/schema.js";

const entry = path.resolve("dist/index.mjs");
let cwd: string;
const run = (...args: string[]) => execa("node", [entry, ...args], { cwd });
const add = (source = "a.json", name = "card") => run("add", source, name, "--yes");
const update = (...args: string[]) => run("update", "--yes", ...args);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const lock = async (): Promise<RegpickLockfile> => JSON.parse(await read(LOCKFILE_NAME));
const item = (files: Record<string, string>, props: Record<string, unknown> = {}) => ({
  name: "card",
  files: Object.entries(files).map(([target, content]) => ({ path: target, target, content })),
  ...props,
});
const manifest = (source: string, ...items: ReturnType<typeof item>[]) =>
  write(source, JSON.stringify({ items }));
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-update-"));
  await manifest("a.json", item({ "card.ts": "one", "label.ts": "initial" }));
  return () => rm(cwd, { force: true, recursive: true });
});

it("preserves edits to sibling files and keeps the original update base", async () => {
  await add();
  await write("label.ts", "my edits");
  await manifest("a.json", item({ "card.ts": "two", "label.ts": "initial" }));
  await update();
  expect(await read("label.ts")).toBe("my edits");
  expect(await read("card.ts")).toBe("two");
  const saved = await lock();
  expect(saved.components.card.files[1].hash).toBe(computeHash("initial"));
  await manifest("a.json", item({ "card.ts": "three", "label.ts": "remote" }));
  await expect(update()).rejects.toThrow(/conflict.*label.ts/);
  expect(await read("card.ts")).toBe("two");
  expect(await read("label.ts")).toBe("my edits");
  expect(await lock()).toEqual(saved);
  await update("--overwrite");
  expect(await read("label.ts")).toBe("remote");
}, 15000);

it("does not claim a file excluded by add, even after an upstream change", async () => {
  await write("regpick.config.json", JSON.stringify({ install: { overwritePolicy: "skip" } }));
  await write("label.ts", "local only");
  await add();
  const saved = await lock();
  await update();
  expect(await lock()).toEqual(saved);
  await manifest("a.json", item({ "card.ts": "two", "label.ts": "changed" }));
  await update("--overwrite");
  expect(await read("label.ts")).toBe("local only");
  expect((await lock()).components.card.files.map((f) => f.path)).toEqual(["card.ts"]);
}, 15000);

it("reports detached paths and requires approval for a new file over local code", async () => {
  await add();
  await write("new.ts", "local only");
  await manifest("a.json", item({ "new.ts": "remote" }));
  await expect(update()).rejects.toThrow(/conflict.*new.ts/);
  expect(await read("new.ts")).toBe("local only");
  const result = await update("--overwrite");
  expect(result.stdout + result.stderr).toMatch(/left on disk.*card.ts/);
  expect(await read("card.ts")).toBe("one");
}, 15000);

it("tracks the same name from different registries and rejects competing owners", async () => {
  await add();
  await manifest("b.json", item({ "second.ts": "second" }));
  await add("b.json");
  const state = await lock();
  expect(state.lockfileVersion).toBe(5);
  expect(Object.values(state.components).map((c) => c.source)).toEqual(["a.json", "b.json"]);
  await manifest("a.json", item({ "card.ts": "updated" }));
  await manifest("b.json", item({ "second.ts": "also updated" }));
  await update();
  expect(await read("card.ts")).toBe("updated");
  expect(await read("second.ts")).toBe("also updated");
  await manifest("c.json", item({ "card.ts": "wrong" }, { name: "other" }));
  await expect(add("c.json", "other")).rejects.toThrow(/already owned/);
  expect(await read("card.ts")).toBe("updated");
}, 15000);

it("applies v5 metadata, packages and registry dependencies once", async () => {
  await write(
    "regpick.config.mjs",
    `export default {plugins: [{
    type: "package-manager", apiVersion: 1, version: "1",name:"test",detect:()=>true,
    buildInstallCommands:(deps,dev)=>[{command:process.execPath,args:["pm.cjs",...deps,...dev]}]
  }]}`,
  );
  await write(
    "pm.cjs",
    `require("node:fs").appendFileSync("calls",process.argv.slice(2).join(","))`,
  );
  await write("card.ts", "one");
  await write(
    LOCKFILE_NAME,
    JSON.stringify({
      lockfileVersion: 5,
      extension: { revision: 1 },
      components: {
        card: {
          name: "card",
          installedAt: "before",
          custom: "retained",
          source: "a.json",
          version: "1",
          files: [{ path: "card.ts", hash: computeHash("one"), customFile: true }],
        },
      },
    }),
  );
  await manifest(
    "a.json",
    item(
      { "card.ts": "one" },
      {
        version: "2",
        dependencies: ["demo"],
        devDependencies: ["types"],
        registryDependencies: ["label"],
      },
    ),
    item({ "label.ts": "required" }, { name: "label" }),
  );
  await update();
  const state = await lock();
  expect(state.lockfileVersion).toBe(5);
  expect(state).toHaveProperty("extension", { revision: 1 });
  expect(state.components.card).toHaveProperty("custom", "retained");
  expect(state.components.card.files[0]).toHaveProperty("customFile", true);
  expect(state.components.card.version).toBe("2");
  expect(state.components.label.files[0].path).toBe("label.ts");
  expect(await read("label.ts")).toBe("required");
  await update();
  expect(await lock()).toEqual(state);
  expect(await read("calls")).toBe("demo,types");
}, 15000);

it("propagates unavailable sources instead of reporting a clean update", async () => {
  await add();
  await write("a.json", "invalid");
  await expect(update()).rejects.toThrow(/RegistryError/);
});

it("handles dependency-only items without a perpetual update", async () => {
  await manifest(
    "a.json",
    item({}, { registryDependencies: ["label"] }),
    item({ "label.ts": "ok" }, { name: "label" }),
  );
  await add();
  expect((await update()).stdout).toContain("No updates found");
});

it("installs and updates referenced components using their own relative paths", async () => {
  await write("a.json", JSON.stringify({ items: [{ name: "card", path: "./card.json" }] }));
  await write(
    "card.json",
    JSON.stringify({ name: "original", files: [{ path: "template.ts", target: "card.ts" }] }),
  );
  await write("template.ts", "one");
  await add();
  expect(await read("card.ts")).toBe("one");
  await write("template.ts", "two");
  await update();
  expect(await read("card.ts")).toBe("two");
  expect((await lock()).components.card.source).toBe("a.json");
  await write("card.json", JSON.stringify({ items: [{ path: "a.json" }] }));
  await expect(update()).rejects.toThrow(/single inline component/);
}, 15000);

it("rejects ambiguous owners before selecting components or changing local files", async () => {
  await add();
  const saved = await lock();
  const raw = JSON.stringify({
    ...saved,
    components: {
      card: saved.components.card,
      second: { ...saved.components.card, name: "card", source: "nested/../a.json", files: [] },
    },
  });
  await write(LOCKFILE_NAME, raw);
  await write("card.ts", "local edit");
  for (const args of [
    ["add", "a.json", "card", "--overwrite", "--yes"],
    ["update", "--yes"],
    ["remove", "card", "--yes"],
    ["track", "a.json", "card", "--yes"],
    ["status"],
    ["doctor"],
  ]) {
    await expect(run(...args)).rejects.toThrow(/Duplicate component identity.*card.*second/);
    expect(await read(LOCKFILE_NAME)).toBe(raw);
    expect(await read("card.ts")).toBe("local edit");
  }
}, 30000);

it("never guesses a missing component name from its storage key", async () => {
  await add();
  const saved = await lock();
  const raw = JSON.stringify({
    ...saved,
    components: { card: { ...saved.components.card, name: undefined } },
  });
  await write(LOCKFILE_NAME, raw);
  await expect(run("remove", "card", "--yes")).rejects.toThrow(/Cannot read/);
  expect(await read(LOCKFILE_NAME)).toBe(raw);
  expect(await read("card.ts")).toBe("one");
});
