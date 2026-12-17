import { interruptAfter } from "../helpers/interrupt.js";
import { execa } from "execa";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { computeHash } from "@/core/hash.js";
import {
  JOURNAL_NAME,
  LOCKFILE_NAME,
  PROJECT_LOCK,
  type InstalledComponent,
} from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const write = (file: string, value: string | Buffer) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const run = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd, timeout: 8000 });
const missing = (file: string) => expect(read(file)).rejects.toMatchObject({ code: "ENOENT" });
const clean = async () => {
  await missing(JOURNAL_NAME);
  const entries = await readdir(cwd);
  expect(entries).not.toContain(PROJECT_LOCK);
  expect(entries.filter((name) => name.endsWith(".tmp"))).toEqual([]);
};
const tracked = (file: string) => ({ path: file, hash: computeHash("original") });
const component = (file: string, overrides: Partial<InstalledComponent> = {}) => ({
  installedAt: "before",
  source: "registry.json",
  version: "1",
  files: [tracked(file)],
  registryDependencies: [],
  ...overrides,
});
const save = (records: Record<string, ReturnType<typeof component>>) => {
  const components = Object.fromEntries(
    Object.entries(records).map(([name, record]) => [name, { name, ...record }]),
  );
  return write(
    LOCKFILE_NAME,
    JSON.stringify({ lockfileVersion: 5, extension: "keep", components }),
  );
};
const preview = async (...names: string[]) =>
  readResult((await run("remove", ...names, "--dry-run", "--json")).stdout);

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "regpick-remove-"));
  cwd = path.join(root, "project");
  await mkdir(cwd);
  await write("button.ts", "original");
  await write("other.ts", "original");
  await save({ button: component("button.ts"), other: component("other.ts") });
  return () => rm(root, { force: true, recursive: true });
});

it("previews and removes only clean files, without loading config, contacting registries or uninstalling packages", async () => {
  const packages = '{"dependencies":{"react":"18"}}';
  await write("package.json", packages);
  await write("regpick.config.mjs", 'throw new Error("must not execute")');
  await write("edited.ts", "my changes");
  await write("unknown.ts", "unhashed");
  await write("skipped.ts", "user file");
  const shared = component("other.ts", { name: "shared", dependencies: ["react@18"] });
  await save({
    button: component("button.ts", {
      dependencies: ["react@18"],
      registryDependencies: ["shared"],
      files: [
        tracked("button.ts"),
        tracked("edited.ts"),
        tracked("gone.ts"),
        { path: "unknown.ts" },
      ],
      skippedPaths: ["skipped.ts"],
    }),
    shared,
  });
  const before = await read(LOCKFILE_NAME);
  await write(JOURNAL_NAME, "unchanged");
  expect(await preview("button")).toEqual({
    schemaVersion: 1,
    command: "remove",
    status: "preview",
    components: [
      {
        name: "button",
        version: "1",
        source: "registry.json",
        files: [
          { path: "button.ts", action: "delete" },
          { path: "edited.ts", action: "keep_modified" },
          { path: "gone.ts", action: "missing" },
          { path: "unknown.ts", action: "keep_unknown" },
          { path: "skipped.ts", action: "keep_skipped" },
        ],
      },
    ],
  });
  expect(await read(JOURNAL_NAME)).toBe("unchanged");
  await rm(path.join(cwd, JOURNAL_NAME));
  await expect(run("remove", "button")).rejects.toThrow(/--yes/);
  expect(await read("button.ts")).toBe("original");
  expect(await read(LOCKFILE_NAME)).toBe(before);
  const result = await run("remove", "button", "--yes");
  expect(result.stdout).toMatch(/keep_modified +edited.ts/);
  await missing("button.ts");
  await missing("gone.ts");
  expect(await read("edited.ts")).toBe("my changes");
  expect(await read("other.ts")).toBe("original");
  expect(await read("unknown.ts")).toBe("unhashed");
  expect(await read("skipped.ts")).toBe("user file");
  expect(await read("package.json")).toBe(packages);
  expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual({
    lockfileVersion: 5,
    extension: "keep",
    components: { shared },
  });
  await clean();
});

it("requires every dependent in the removal and never cascades to other components", async () => {
  await save({
    button: component("button.ts"),
    toolbar: component("other.ts", { source: "./registry.json", registryDependencies: ["button"] }),
  });
  const before = await read(LOCKFILE_NAME);
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/toolbar requires button/);
  const failure = await execa(process.execPath, [bin, "remove", "button", "--dry-run", "--json"], {
    cwd,
    reject: false,
  });
  expect(failure.exitCode).toBe(1);
  expect(readResult(failure.stdout)).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: { dependents: [{ name: "toolbar", dependency: "button" }] },
    },
  });
  expect(await read(LOCKFILE_NAME)).toBe(before);
  await run("remove", "toolbar", "button", "--yes");
  await missing("button.ts");
  await missing("other.ts");
  expect(JSON.parse(await read(LOCKFILE_NAME)).components).toEqual({});
  await clean();
});

it("checks missing registry metadata per record in a v5 lockfile", async () => {
  const legacy = (file: string) =>
    component(file, { registryDependencies: undefined, version: "0.0.0" });
  const before = JSON.stringify({
    lockfileVersion: 5,
    components: {
      button: { ...legacy("button.ts"), name: "button" },
      toolbar: { ...legacy("other.ts"), name: "toolbar" },
    },
  });
  await write(LOCKFILE_NAME, before);
  const blocked = await execa(process.execPath, [bin, "remove", "button", "--dry-run", "--json"], {
    cwd,
    reject: false,
  });
  expect(blocked.exitCode).toBe(1);
  expect(readResult(blocked.stdout)).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: { unverifiedComponents: [{ name: "toolbar", source: "registry.json" }] },
    },
  });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/Cannot verify removal.*toolbar/);
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect(await read("button.ts")).toBe("original");
  await clean();

  // An upgraded record may still lack registry dependency metadata.
  // Learn the empty and non-empty lists once, without touching customized files.
  const catalog = (registryDependencies: string[]) =>
    write(
      "registry.json",
      JSON.stringify([
        { name: "button", files: [{ target: "button.ts", content: "original" }] },
        {
          name: "toolbar",
          registryDependencies,
          files: [{ target: "other.ts", content: "original" }],
        },
      ]),
    );
  await catalog(["button"]);
  await write("other.ts", "local toolbar");
  const refresh = await run("update", "toolbar", "--diff", "--json");
  expect(readResult(refresh.stdout)).toMatchObject({
    status: "updates_available",
    components: [
      {
        name: "button",
        registryDependencies: { current: null, planned: [] },
        files: { details: [{ action: "preserve" }] },
      },
      {
        name: "toolbar",
        registryDependencies: { current: null, planned: ["button"] },
        files: { details: [{ action: "preserve" }] },
      },
    ],
  });
  expect(await read(LOCKFILE_NAME)).toBe(before);
  await run("update", "toolbar", "--yes");
  await run("update", "--check");
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/toolbar requires button/);
  await catalog([]);
  expect((await run("update", "toolbar", "--dry-run")).stdout).toContain(
    "registry dependencies: button -> none",
  );
  await run("update", "toolbar", "--yes");
  await run("remove", "button", "--yes");
  await missing("button.ts");
  expect(await read("other.ts")).toBe("local toolbar");
  await clean();
}, 25000);

it("ignores unrelated registries and can remove a whole legacy group while offline", async () => {
  const legacy = { registryDependencies: undefined };
  await save({
    button: component("button.ts", legacy),
    toolbar: component("other.ts", legacy),
    icon: component("icon.ts", { ...legacy, source: "other.json" }),
  });
  await run("remove", "toolbar", "button", "--yes");
  await missing("button.ts");
  await missing("other.ts");
  expect(Object.keys(JSON.parse(await read(LOCKFILE_NAME)).components)).toEqual(["icon"]);
  await clean();
});

it("disambiguates identical names by alias and respects registry-local dependency identity", async () => {
  await write(
    "regpick.config.json",
    JSON.stringify({ registry: { sources: { ui: "./other.json" } } }),
  );
  await save({
    button: component("button.ts"),
    "button#2": component("other.ts", { name: "button", source: "other.json" }),
    toolbar: component("", { files: [], registryDependencies: ["button"] }),
  });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/--registry/);
  await expect(run("remove", "missing", "--yes")).rejects.toThrow(/Unknown installed/);
  await run("remove", "button", "--registry", "ui", "--yes");
  await missing("other.ts");
  expect(await read("button.ts")).toBe("original");
  expect(Object.keys(JSON.parse(await read(LOCKFILE_NAME)).components)).toEqual([
    "button",
    "toolbar",
  ]);
});

it("keeps paths outside the project, symlinked directories and non-regular targets", async () => {
  await write("../outside.ts", "original");
  await mkdir(path.join(cwd, "dir"));
  await write("dir/nested.ts", "original");
  await mkdir(path.join(cwd, "dir/.git"));
  await write("dir/.git/keep", "original");
  await symlink(path.join(cwd, "dir"), path.join(cwd, "link"), "junction");
  await save({
    button: component("button.ts", {
      files: [
        tracked("../outside.ts"),
        tracked("link/nested.ts"),
        tracked("dir"),
        tracked("dir/.git/keep"),
      ],
    }),
  });
  expect(
    (await preview("button")).components[0].files.map((file: { action: string }) => file.action),
  ).toEqual(["keep_external", "keep_unsafe", "keep_unsafe", "keep_unsafe"]);
  await run("remove", "button", "--yes");
  expect(await read("../outside.ts")).toBe("original");
  expect(await read("dir/nested.ts")).toBe("original");
  expect(await read("dir/.git/keep")).toBe("original");
  await clean();
});

it("rejects competing owners and protected state paths before any deletion", async () => {
  await save({ button: component("button.ts"), other: component("./button.ts") });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/already owned/);
  await save({
    button: component("button.ts", { files: [tracked("button.ts"), tracked(LOCKFILE_NAME)] }),
  });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/Protected removal target/);
  await save({ button: component("button.ts", { skippedPaths: ["./button.ts"] }) });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/Protected removal target/);
  expect(await read("button.ts")).toBe("original");
  await clean();
});

it("refuses a removal journal that would delete a file during recovery", async () => {
  const journal = JSON.stringify({
    id: "interrupted",
    command: "remove",
    status: "pending",
    currentStep: "transaction",
    lockfileWasAbsent: false,
    lockfileBeforeHash: computeHash(await read(LOCKFILE_NAME)),
    hasExternalFiles: false,
    installDependencies: false,
    lastCompletedStep: "write_journal",
    backups: [],
    plannedFiles: ["button.ts"],
    plannedHashes: { "button.ts": computeHash("original") },
    lockfilePath: path.join(cwd, LOCKFILE_NAME),
    lockfileAfterHash: computeHash("next"),
    lockfileBackup: JSON.parse(await read(LOCKFILE_NAME)),
  });
  await write(JOURNAL_NAME, journal);
  await expect(run("init", "--yes")).rejects.toThrow(/Cannot read/);
  expect(await read("button.ts")).toBe("original");
  expect(await read(JOURNAL_NAME)).toBe(journal);
});

// Stop real CLI children immediately after a journal step, atomic lockfile
// replacement or deletion. No production failure hooks or timing assumptions.
async function interrupt(stop: string) {
  await write("interrupt.mjs", interruptAfter(stop));
  const result = await execa(
    process.execPath,
    ["--import", "./interrupt.mjs", bin, "remove", "button", "other", "--yes"],
    { cwd, reject: false },
  );
  expect(result.exitCode, result.stderr).toBe(86);
}

it.each(["write_journal", "button.ts", "commit_files", LOCKFILE_NAME, "commit_lockfile"])(
  "recovers a removal interrupted at %s",
  async (stop) => {
    const original = Buffer.from([255, 0, 97]);
    await write("button.ts", original);
    await chmod(path.join(cwd, "button.ts"), 0o750);
    const mode = (await stat(path.join(cwd, "button.ts"))).mode & 0o777;
    await save({
      button: component("button.ts", {
        files: [{ path: "button.ts", hash: computeHash(original) }],
      }),
      other: component("other.ts"),
    });
    const before = JSON.parse(await read(LOCKFILE_NAME));
    await interrupt(stop);
    const journal = await read(JOURNAL_NAME);
    expect(JSON.parse(journal)).toMatchObject({
      command: "remove",
      plannedFiles: [],
      backups: [{ after: null }, { after: null }],
    });
    await run("status");
    expect(await read(JOURNAL_NAME)).toBe(journal);
    const recovery = await run("init", "--yes");
    expect(recovery.stdout).toContain("Recovery completed.");
    if (stop === "commit_lockfile") {
      await missing("button.ts");
      await missing("other.ts");
      expect(JSON.parse(await read(LOCKFILE_NAME)).components).toEqual({});
    } else {
      expect(await readFile(path.join(cwd, "button.ts"))).toEqual(original);
      expect((await stat(path.join(cwd, "button.ts"))).mode & 0o777).toBe(mode);
      expect(await read("other.ts")).toBe("original");
      expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual(before);
    }
    await clean();
  },
  15000,
);

it("cleans up the restored file's temporary link after a second interruption", async () => {
  await interrupt("button.ts");
  const retried = await execa(
    process.execPath,
    ["--import", "./interrupt.mjs", bin, "init", "--yes"],
    { cwd, reject: false },
  );
  expect(retried.exitCode, retried.stderr).toBe(86);
  expect(await read("button.ts")).toBe("original");
  expect((await readdir(cwd)).filter((name) => name.endsWith(".tmp"))).toHaveLength(1);
  await run("init", "--yes");
  expect(await read("button.ts")).toBe("original");
  expect(await read("other.ts")).toBe("original");
  await clean();
});

it("retries restoration without replacing a temporary file left before publication", async () => {
  await interrupt("button.ts");
  await write(
    "before-link.mjs",
    `import fs from "node:fs/promises";
     import { syncBuiltinESMExports } from "node:module";
     const link = fs.link;
     fs.link = async (from, to) => {
       if (to.endsWith("button.ts")) process.exit(86);
       await link(from, to);
     };
     syncBuiltinESMExports();`,
  );
  const retried = await execa(
    process.execPath,
    ["--import", "./before-link.mjs", bin, "init", "--yes"],
    { cwd, reject: false },
  );
  expect(retried.exitCode, retried.stderr).toBe(86);
  await missing("button.ts");
  const [unverified] = (await readdir(cwd)).filter((name) => name.endsWith(".tmp"));
  await write(unverified, "local edits");
  await run("init", "--yes");
  expect(await read("button.ts")).toBe("original");
  expect(await read(unverified)).toBe("local edits");
  await missing(JOURNAL_NAME);
});

it("does not overwrite a file recreated between removal and recovery", async () => {
  await interrupt("button.ts");
  await write("button.ts", "new local file");
  const pending = await read(JOURNAL_NAME);
  await expect(run("init", "--yes")).rejects.toThrow(/File has changed/);
  expect(await read("button.ts")).toBe("new local file");
  expect(await read(JOURNAL_NAME)).toBe(pending);
  await rm(path.join(cwd, "button.ts"));
  await run("init", "--yes");
  expect(await read("button.ts")).toBe("original");
  await clean();
});

it("never deletes a source-less owner or resolves it by selecting another registry", async () => {
  const button = component("button.ts", { source: undefined });
  await save({ button });
  await expect(run("remove", "button", "--yes")).rejects.toThrow(/Missing registry source.*button/);
  await save({ button, "button#2": component("other.ts", { name: "button" }) });
  const raw = await read(LOCKFILE_NAME);
  const args = ["remove", "button", "--registry", "registry.json"];
  const result = await execa(process.execPath, [bin, ...args, "--dry-run", "--json"], {
    cwd,
    reject: false,
  });
  expect(result.exitCode).toBe(1);
  expect(readResult(result.stdout)).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: { unverifiedComponents: [{ name: "button", source: null }] },
    },
  });
  await expect(run(...args, "--yes")).rejects.toThrow(/Missing registry source/);
  expect(await read("button.ts")).toBe("original");
  expect(await read("other.ts")).toBe("original");
  expect(await read(LOCKFILE_NAME)).toBe(raw);
  await clean();
}, 15000);

it.skipIf(process.platform === "win32")(
  "keeps a newline in a file name inside a single removal row",
  async () => {
    const name = "edited.ts\n  delete         other.ts";
    await write(name, "modified");
    await save({ button: component(name) });
    const { stdout } = await run("preview", "remove", "button");
    expect(stdout).toContain(JSON.stringify(name));
    expect(stdout).not.toContain(name);
    expect(await preview("button")).toMatchObject({
      components: [{ files: [{ path: name, action: "keep_modified" }] }],
    });
    expect(await read(name)).toBe("modified");
    expect(await read("other.ts")).toBe("original");
    await clean();
  },
);
