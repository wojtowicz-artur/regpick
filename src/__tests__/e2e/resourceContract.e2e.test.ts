import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { openProject, type ProjectPlan } from "@/config.js";
import { openWriter } from "@/write.js";
import { summarizeUpdate } from "@/review.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import type { Resource } from "@/domain/resources.js";
import { interruptAfter } from "../helpers/interrupt.js";

// Every resource kind must supply a binding input to the same approval.
// The package manager owns package.json and only runs after the project commit.
const targets = {
  file: "src/components/ui/button.tsx",
  "css-variable": "globals.css",
  "json-property": "tokens.json",
  package: "package.json",
} as const satisfies Record<Resource["kind"], string>;
const bin = path.resolve("bin/regpick.js");
const consent = { project: true, packages: "allow" } as const;
let cwd: string;
const write = (target: string, value: unknown) =>
  writeFile(path.join(cwd, target), typeof value === "string" ? value : JSON.stringify(value));
const read = (target: string) => readFile(path.join(cwd, target), "utf8");
async function snapshot() {
  return {
    contents: Object.fromEntries(
      await Promise.all(
        Object.entries(targets).map(async ([kind, target]) => [kind, await read(target)] as const),
      ),
    ),
    lock: await read(LOCKFILE_NAME),
    entries: (await readdir(cwd)).sort(),
  };
}
function ready(input: ProjectPlan) {
  if (input.status !== "ready") throw new Error(JSON.stringify(input));
  return input;
}
const plan = async (diff = false) =>
  ready(await openProject({ cwd }).plan({ kind: "update" }, { diff }));
async function writeRegistry(radius: number) {
  await write("r/button.json", {
    name: "button",
    type: "registry:ui",
    files: [
      { type: "registry:ui", path: "ui/button.tsx", content: `export const radius = ${radius};\n` },
    ],
    cssVars: { light: { radius: radius + "px" } },
  });
  await write("catalog.json", {
    items: [
      {
        name: "palette",
        files: [],
        jsonProperties: [
          { path: targets["json-property"], pointer: "/theme/radius", value: radius },
        ],
        dependencies: radius === 8 ? [] : ["design-tokens@^2"],
      },
    ],
  });
}

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-contract-"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  await mkdir(path.join(cwd, "r"));
  await write("components.json", {
    tailwind: { css: "./globals.css", cssVariables: true },
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@team": "r/{name}.json" },
  });
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
  await write(targets["css-variable"], ":root {}\n");
  await write(targets["json-property"], '{"theme":{},"private":"local data"}\n');
  await write(targets.package, { private: true });
  await write(
    "regpick.config.mjs",
    `
    export default {install:{jsonTargets:["tokens.json"]},plugins:[{
      type: "package-manager", apiVersion: 1, version: "1",name:"local",detect:()=>true,
      buildInstallCommands:deps=>[{command:process.execPath,args:["manager.cjs",...deps]}]
    }]};`,
  );
  // A local executable observes actual commit order. Never contact npm.
  await write(
    "manager.cjs",
    `
    const {appendFileSync,readFileSync,writeFileSync}=require("node:fs");
    const lock=JSON.parse(readFileSync("${LOCKFILE_NAME}","utf8"));
    const seen={
      args:process.argv.slice(2),
      dependencies:lock.components.palette.dependencies,
      documents:${JSON.stringify([targets.file, targets["css-variable"], targets["json-property"]])}.map(file=>readFileSync(file,"utf8"))
    };
    appendFileSync("calls", JSON.stringify(seen)+"\\n");
    writeFileSync("package.json",JSON.stringify({private:true,dependencies:{"design-tokens":"^2"}}));`,
  );
  await writeRegistry(8);
  for (const [registry, component] of [
    ["@team", "button"],
    ["./catalog.json", "palette"],
  ]) {
    const add = ready(
      await openProject({ cwd }).plan({ kind: "add", registry, components: [component] }),
    );
    expect(await openWriter({ cwd }).apply(add.ref, consent)).toMatchObject({ status: "applied" });
  }
  await writeRegistry(12);
  return () => {
    vi.unstubAllEnvs();
    return rm(cwd, { recursive: true, force: true });
  };
});

it.each(Object.entries(targets))(
  "a change to %s invalidates the entire reviewed update",
  async (_kind, target) => {
    const approved = await plan();
    const before = await read(target);
    await write(target, before + " ");
    const changed = await snapshot();
    const receipt = await openWriter({ cwd }).apply(approved.ref, consent);
    expect(receipt).toMatchObject({ status: "stale" });
    expect(await snapshot()).toEqual(changed);
    await write(target, before);
    expect((await plan()).ref).toEqual(approved.ref);
  },
);

it("plans without writes, binds all four decisions and checks package consent before committing", async () => {
  const before = await snapshot();
  const first = await plan(true);
  const plain = await plan();
  expect(plain.ref).toEqual(first.ref);
  for (const member of [...(plain.view.jsonProperties ?? []), ...(plain.view.cssVariables ?? [])]) {
    expect(member).not.toHaveProperty("content");
    expect(member).not.toHaveProperty("managed");
    expect(member).not.toHaveProperty("diff");
  }
  expect(JSON.stringify(first)).not.toContain("local data");
  expect(summarizeUpdate(first.view)).toMatchObject({
    writes: 3,
    packages: 1,
    components: 2,
    outcome: "ready",
  });
  expect(first.view.cssVariables).toMatchObject([{ action: "replace" }]);
  expect(first.view.jsonProperties).toMatchObject([{ action: "replace" }]);
  expect(first.execution.commands).toMatchObject([{ args: ["manager.cjs", "design-tokens@^2"] }]);
  expect(await snapshot()).toEqual(before);
  const writer = openWriter({ cwd });
  expect(await writer.apply(first.ref, { project: true, packages: "deny" })).toMatchObject({
    status: "error",
  });
  expect(await snapshot()).toEqual(before);
  expect(await writer.apply(JSON.parse(JSON.stringify(first.ref)), consent)).toMatchObject({
    status: "applied",
    packages: "installed",
  });
  const [file, css, json] = await Promise.all(
    [targets.file, targets["css-variable"], targets["json-property"]].map(read),
  );
  expect(file).toContain("radius = 12");
  expect(css).toContain("--radius: 12px");
  expect(JSON.parse(json)).toEqual({ theme: { radius: 12 }, private: "local data" });
  expect(JSON.parse(await read("calls"))).toEqual({
    args: ["design-tokens@^2"],
    dependencies: ["design-tokens@^2"],
    documents: [file, css, json],
  });
  expect(await openProject({ cwd }).plan({ kind: "update" })).toMatchObject({
    status: "unchanged",
  });
  const after = await snapshot();
  expect(await writer.apply(first.ref, consent)).toMatchObject({ status: "stale" });
  expect(await snapshot()).toEqual(after);
  expect((await read("calls")).trim().split("\n")).toHaveLength(1);
});

it("recovers every project target together after interruption before package reconciliation", async () => {
  await write("interrupt.mjs", interruptAfter(LOCKFILE_NAME));
  const before = await snapshot();
  const interrupted = await execa(
    process.execPath,
    ["--import", "./interrupt.mjs", bin, "update", "--offline", "--yes"],
    { cwd, reject: false },
  );
  expect(interrupted.exitCode, interrupted.stderr).toBe(86);
  const journal = JSON.parse(await read(JOURNAL_NAME));
  expect(
    journal.backups.map((b: { path: string }) => b.path.split(path.sep).join("/")).sort(),
  ).toEqual([targets.file, targets["json-property"], targets["css-variable"]].sort());
  const interruptedState = await snapshot();
  for (const kind of ["file", "css-variable", "json-property"])
    expect(interruptedState.contents[kind]).not.toBe(before.contents[kind]);
  expect(JSON.parse(interruptedState.lock)).not.toEqual(JSON.parse(before.lock));
  expect(interruptedState.contents.package).toBe(before.contents.package);
  expect(await readdir(cwd)).not.toContain("calls");
  await execa(process.execPath, [bin, "init", "--yes"], { cwd });
  const restored = await snapshot();
  expect(restored.contents).toEqual(before.contents);
  // Recovery serializes the decoded lockfile. Field order can change.
  expect(JSON.parse(restored.lock)).toEqual(JSON.parse(before.lock));
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  expect(await readdir(cwd)).not.toContain("calls");
});

it("preserves local edits to all four targets when the last owners leave", async () => {
  const update = await plan();
  const writer = openWriter({ cwd });
  expect(await writer.apply(update.ref, consent)).toMatchObject({ status: "applied" });
  await write(targets.file, "// local version\n");
  await write(targets["css-variable"], ":root { --radius: 16px; }\n");
  await write(targets["json-property"], { theme: { radius: 16 } });
  await write(targets.package, { private: true, dependencies: { "design-tokens": "^3" } });
  const edited = await snapshot();
  const remove = ready(
    await openProject({ cwd }).plan({ kind: "remove", components: ["@team/button", "palette"] }),
  );
  expect(remove.view.cssVariables).toMatchObject([{ action: "keep_modified" }]);
  expect(remove.view.jsonProperties).toMatchObject([{ action: "keep_modified" }]);
  expect(remove.execution.commands).toEqual([]);
  expect(await writer.apply(remove.ref, consent)).toMatchObject({ status: "applied" });
  const after = await snapshot();
  expect(after.contents).toEqual(edited.contents);
  expect(JSON.parse(after.lock).components).toEqual({});
  expect((await read("calls")).trim().split("\n")).toHaveLength(1);
});
