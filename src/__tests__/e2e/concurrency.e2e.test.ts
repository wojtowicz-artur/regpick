import { openProject } from "@/config.js";
import { openWriter } from "@/write.js";
import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK } from "@/domain/models/state.js";

const entry = path.resolve("dist/index.mjs");
let cwd: string;
const run = (...args: string[]) => execa("node", [entry, ...args], { cwd });
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, content: string) => writeFile(path.join(cwd, file), content);
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-overlap-"));
  await write(
    "registry.json",
    JSON.stringify({
      items: ["alpha", "beta"].map((name) => ({
        name,
        files: [{ path: name + ".ts", target: name + ".ts", content: name }],
        dependencies: name === "alpha" ? ["demo"] : [],
      })),
    }),
  );
  await write(
    "regpick.config.mjs",
    `
    export default { plugins: [{
      type: "package-manager", apiVersion: 1, version: "1", name: "test", detect: () => true,
      buildInstallCommands: () => [{command: process.execPath, args: ["pause.cjs"]}],
    }] };`,
  );
  await write(
    "pause.cjs",
    `
    const fs = require("node:fs");
    fs.writeFileSync("ready", "ok");
    setInterval(() => { if (fs.existsSync("continue")) process.exit(0) }, 20);
    setTimeout(() => process.exit(1), 15000);`,
  );
  return () => rm(cwd, { force: true, recursive: true });
});

it("keeps live journals intact, rejects concurrent writers and permits retry", async () => {
  const first = run("add", "registry.json", "alpha", "--yes");
  try {
    await expect.poll(() => read("ready").catch(() => ""), { timeout: 8000 }).toBe("ok");
    const journal = await read(JOURNAL_NAME);
    await run("list", "registry.json");
    await expect(run("add", "registry.json", "beta", "--yes")).rejects.toThrow(
      /Cannot lock project/,
    );
    expect(await read(JOURNAL_NAME)).toEqual(journal);
  } finally {
    await write("continue", "ok");
    await first;
  }
  await run("add", "registry.json", "beta", "--yes");
  expect(Object.keys(JSON.parse(await read(LOCKFILE_NAME)).components)).toEqual(["alpha", "beta"]);
}, 20000);

it("shares the CLI lock with the SDK and invalidates a waiting approval after commit", async () => {
  const project = openProject({ cwd });
  const request = { kind: "add", registry: "registry.json", components: ["beta"] } as const;
  const before = await project.plan(request);
  if (before.status !== "ready") throw new Error(JSON.stringify(before));
  const writer = openWriter({ cwd });
  const consent = { project: true, packages: "deny" } as const;
  const active = run("add", "registry.json", "alpha", "--yes");
  try {
    await expect.poll(() => read("ready").catch(() => ""), { timeout: 8000 }).toBe("ok");
    const journal = await read(JOURNAL_NAME);
    expect(await writer.apply(before.ref, consent)).toMatchObject({
      status: "error",
      error: { code: "FileSystemError", message: expect.stringContaining("Cannot lock project") },
    });
    expect(await read(JOURNAL_NAME)).toBe(journal);
    expect(await readdir(cwd)).not.toContain("beta.ts");
  } finally {
    await write("continue", "ok");
    await active;
  }
  expect(await writer.apply(before.ref, consent)).toEqual({ status: "stale" });
  const after = await project.plan(request);
  if (after.status !== "ready") throw new Error(JSON.stringify(after));
  expect(await writer.apply(after.ref, consent)).toMatchObject({ status: "applied" });
  expect(await read("beta.ts")).toBe("beta");
  expect(await readdir(cwd)).not.toContain(PROJECT_LOCK);
}, 20000);

it("reclaims a dead writer's lock before the next write", async () => {
  await write(
    "regpick.config.mjs",
    `export default {plugins: [{
    type: "file-transform", apiVersion: 1, version: "1",name:"stop",transform(){ process.exit(9) }
  }]}`,
  );
  await expect(run("add", "registry.json", "beta", "--yes")).rejects.toMatchObject({ exitCode: 9 });
  await write("regpick.config.mjs", "export default {}");
  await run("add", "registry.json", "beta", "--yes");
  expect(await read("beta.ts")).toBe("beta");
  await expect(read(PROJECT_LOCK)).rejects.toMatchObject({ code: "ENOENT" });
}, 10000);

it.each(["create", "replace", "lockfile"])(
  "preserves a concurrent %s during the file commit and allows recovery",
  async (scenario) => {
    const target = "generated/card.ts";
    await write(
      "registry.json",
      JSON.stringify({
        items: [{ name: "card", files: [{ path: "card.ts", target, content: "generated" }] }],
      }),
    );
    if (scenario === "replace") {
      await mkdir(path.join(cwd, "generated"));
      await write(target, "original");
    }
    const outsideLock = JSON.stringify({ lockfileVersion: 5, components: {}, extension: "manual" });
    // Inject an editor save after fsync but before rename, race exclusive
    // creation at link time, or edit the lockfile after publishing the file.
    await write(
      "editor.mjs",
      `
      import fs from "node:fs/promises";
      import path from "node:path";
      import { syncBuiltinESMExports } from "node:module";
      const scenario = ${JSON.stringify(scenario)};
      const target = path.resolve("${target}");
      const { open, link } = fs;
      fs.open = async (file,...args) => {
        const handle = await open(file,...args);
        if (scenario === "replace" && path.dirname(file) === path.dirname(target) && file.endsWith(".tmp")) {
          const sync = handle.sync.bind(handle);
          handle.sync = async () => {
            await sync();
            await fs.writeFile(target,"manual");
          };
        }
        return handle;
      };
      fs.link = async (from,to) => {
        if (to === target && scenario === "create") await fs.writeFile(target,"manual");
        await link(from,to);
        if (to === target && scenario === "lockfile")
          await fs.writeFile("${LOCKFILE_NAME}", ${JSON.stringify(outsideLock)});
      };
      syncBuiltinESMExports();
    `,
    );
    const child = await execa(
      process.execPath,
      ["--import", "./editor.mjs", entry, "add", "registry.json", "card", "--yes", "--overwrite"],
      { cwd, reject: false },
    );
    expect(child.exitCode, child.stderr).toBe(1);
    expect(await read(JOURNAL_NAME)).toContain("write_journal");
    expect(await readdir(path.join(cwd, "generated"))).toEqual(["card.ts"]);
    if (scenario === "lockfile") {
      expect(child.stderr).toContain("lockfile changed while writing");
      expect(await read(LOCKFILE_NAME)).toBe(outsideLock);
      expect(await read(target)).toBe("generated");
      const pending = await read(JOURNAL_NAME);
      await expect(run("init", "--yes")).rejects.toThrow(/lockfile changed/);
      expect(await read(LOCKFILE_NAME)).toBe(outsideLock);
      expect(await read(JOURNAL_NAME)).toBe(pending);
      expect(await read(target)).toBe("generated");
      await rename(path.join(cwd, LOCKFILE_NAME), path.join(cwd, "saved.json"));
    } else {
      expect(await read(target)).toBe("manual");
      await expect(run("init", "--yes")).rejects.toThrow(/Recovery failed/);
      expect(await read(target)).toBe("manual");
      await rename(path.join(cwd, target), path.join(cwd, "preserved.ts"));
      if (scenario === "replace") await write(target, "original");
    }
    await run("init", "--yes");
    if (scenario === "lockfile") expect(await read("saved.json")).toBe(outsideLock);
    else expect(await read("preserved.ts")).toBe("manual");
    if (scenario === "replace") expect(await read(target)).toBe("original");
    else await expect(read(target)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(read(JOURNAL_NAME)).rejects.toMatchObject({ code: "ENOENT" });
  },
  15000,
);

it.each(["create", "replace", "recover"])(
  "keeps a lockfile saved while Regpick is preparing to %s it",
  async (operation) => {
    const manual = JSON.stringify({ lockfileVersion: 5, components: {}, edit: "manual" });
    const original = JSON.stringify({ lockfileVersion: 5, components: {}, edit: "original" });
    if (operation !== "create") await write(LOCKFILE_NAME, original);
    await write(
      "late.mjs",
      `
      import fs from "node:fs/promises";
      import { syncBuiltinESMExports } from "node:module";
      const open = fs.open;
      fs.open = async (file,...args) => {
        const handle = await open(file,...args);
        if (!file.endsWith(".tmp")) return handle;
        const sync = handle.sync.bind(handle);
        handle.sync = async () => {
          await sync();
          const contents = await fs.readFile(file, "utf8");
          if (!contents.startsWith("{") || !JSON.parse(contents).lockfileVersion) return;
          if (process.env.STOP_BEFORE_JOURNAL_UPDATE) return;
          await fs.writeFile("${LOCKFILE_NAME}", ${JSON.stringify(manual)});
        };
        return handle;
      };
      const rename = fs.rename;
      fs.rename = async (from,to) => {
        await rename(from,to);
        if (to.endsWith("${LOCKFILE_NAME}") && process.env.STOP_BEFORE_JOURNAL_UPDATE) process.exit(86);
      };
      syncBuiltinESMExports();
    `,
    );
    const args = ["--import", "./late.mjs", entry];
    const add = ["add", "registry.json", "beta", "--yes"];
    let restore = original;
    if (operation === "recover") {
      const crashed = await execa(process.execPath, [...args, ...add], {
        cwd,
        reject: false,
        env: { STOP_BEFORE_JOURNAL_UPDATE: "1" },
      });
      expect(crashed.exitCode, crashed.stderr).toBe(86);
      restore = await read(LOCKFILE_NAME);
    }
    const result = await execa(
      process.execPath,
      [...args, ...(operation === "recover" ? ["init", "--yes"] : add)],
      { cwd, reject: false },
    );
    expect(await read(LOCKFILE_NAME)).toBe(manual);
    expect(result.exitCode, result.stderr).toBe(1);
    expect(await read(JOURNAL_NAME)).toContain("commit_files");
    await expect(run("init", "--yes")).rejects.toThrow(/lockfile changed/);
    expect(await read(LOCKFILE_NAME)).toBe(manual);
    if (operation === "create")
      await rename(path.join(cwd, LOCKFILE_NAME), path.join(cwd, "saved.json"));
    else await write(LOCKFILE_NAME, restore);
    await run("init", "--yes");
    if (operation === "create")
      await expect(read(LOCKFILE_NAME)).rejects.toMatchObject({ code: "ENOENT" });
    else if (operation === "replace") expect(await read(LOCKFILE_NAME)).toBe(original);
    else
      expect(JSON.parse(await read(LOCKFILE_NAME))).toMatchObject({
        edit: "original",
        components: {},
      });
    await expect(read("beta.ts")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(read(JOURNAL_NAME)).rejects.toMatchObject({ code: "ENOENT" });
  },
  15000,
);
