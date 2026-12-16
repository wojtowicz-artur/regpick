import { execa } from "execa";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
const base = "start\nunchanged\nend\n";
const local = "my edit\nunchanged\nend\n";
const incoming = "start\nunchanged\nupdated\n";
const merged = "my edit\nunchanged\nupdated\n";
let cwd: string;
let cache: string;
const run = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd, env: { REGPICK_CACHE_DIR: cache } });
const json = async (...args: string[]) => readResult((await run(...args, "--json")).stdout);
const preview = async (...args: string[]) =>
  (await json("update", "card", "--merge", "--dry-run", ...args)).components[0].files;
const add = (...args: string[]) => run("add", "registry.json", "card", "--yes", ...args);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: string | Buffer) => writeFile(path.join(cwd, file), value);
const registry = (content: string, others: Record<string, string> = {}) => {
  const files = Object.entries({ "card.ts": content, ...others }).map(([target, content]) => ({
    path: target,
    target,
    content,
  }));
  return write("registry.json", JSON.stringify({ items: [{ name: "card", files }] }));
};
const snapshots = async () => {
  const folder = path.join(cache, "regpick");
  const [project] = await readdir(folder);
  return Promise.all(
    (await readdir(path.join(folder, project))).map(async (name) => {
      const file = path.join(folder, project, name);
      return { name, file, content: (await readFile(file, "utf8")).slice(65) };
    }),
  );
};

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "regpick-merge-"));
  cwd = path.join(root, "project");
  cache = path.join(root, "cache");
  await mkdir(cwd);
  await registry(base);
  return () => rm(root, { force: true, recursive: true });
});

it("previews the actual merge, keeps local edits across releases and advances only the upstream hash", async () => {
  await add("--save-base");
  await write("card.ts", local);
  await registry(incoming);
  const old = await read(LOCKFILE_NAME);
  const files = await preview();
  expect(files).toEqual({
    created: 0,
    modified: 1,
    conflicts: 0,
    details: [{ path: "card.ts", action: "merge" }],
  });
  const patch = (await preview("--diff")).details[0].diff;
  expect(patch).toContain("-end\n+updated");
  expect(patch).not.toContain("-my edit");
  expect(await read("card.ts")).toBe(local);
  expect(await read(LOCKFILE_NAME)).toBe(old);
  expect((await snapshots()).map((f) => f.content)).toEqual([base]);
  await expect(run("update", "card", "--yes")).rejects.toThrow(/conflict/);
  expect((await run("update", "card", "--yes", "--merge")).stdout).toContain("Merged card.ts");
  expect(await read("card.ts")).toBe(merged);
  expect(JSON.parse(await read(LOCKFILE_NAME)).components.card.files[0].hash).toBe(
    computeHash(incoming),
  );
  expect((await json("status")).components[0].files[0].status).toBe("modified");
  expect((await json("update", "--check", "--merge")).status).toBe("up_to_date");
  await registry(incoming + "more\n");
  await run("update", "--merge", "--all");
  expect(await read("card.ts")).toBe(merged + "more\n");
  const bases = await snapshots();
  expect(bases.every(({ name }) => name.startsWith("base-"))).toBe(true);
  expect(bases.map((f) => f.content).sort()).toEqual([base, incoming, incoming + "more\n"].sort());
}, 20000);

it("merges replacements inside a run of empty lines without inserting a spare line", async () => {
  await registry("start\n\n\n\nend\n");
  await add("--save-base");
  const custom = "start\nlocal\n\n\nend\n";
  await write("card.ts", custom);
  await registry("start\n\nregistry\n\nend\n");
  expect((await preview()).details).toEqual([{ path: "card.ts", action: "merge" }]);
  expect(await read("card.ts")).toBe(custom);
  await run("update", "card", "--merge", "--yes");
  expect(await read("card.ts")).toBe("start\nlocal\nregistry\n\nend\n");
}, 15000);

it("can prepare existing installs using verified, transformed registry content without project writes", async () => {
  await write(
    "regpick.config.mjs",
    'export default {plugins: [{type: "file-transform", apiVersion: 1, version: "1", name:"capitalize", transform: ({content: s}) => s.replace("start","START")}]}',
  );
  await add("--save-base", "--dry-run");
  await add();
  const old = await read(LOCKFILE_NAME);
  expect(await read("card.ts")).toBe(base.replace("start", "START"));
  await write("card.ts", local);
  await run("update", "card", "--merge", "--check");
  expect((await json("cache", "list")).entries).toEqual([]);
  expect((await run("update", "card", "--save-base")).stdout).toContain("Saved merge bases: 1");
  expect(await read(LOCKFILE_NAME)).toBe(old);
  expect((await snapshots()).map((f) => f.content)).toEqual([base.replace("start", "START")]);
  await registry(incoming);
  await run("update", "card", "--merge");
  expect(await read("card.ts")).toBe(merged);
}, 15000);

it.each(["--save-base", "--merge"])(
  "warms unchanged selections and required dependencies during a mixed %s update",
  async (flag) => {
    const publish = (card: string, button: string) =>
      write(
        "registry.json",
        JSON.stringify({
          items: Object.entries({ card, button, theme: "theme", extra: "excluded" }).map(
            ([name, content]) => ({
              name,
              registryDependencies: name === "card" ? ["theme"] : [],
              files: [{ path: name + ".ts", target: name + ".ts", content }],
            }),
          ),
        }),
      );
    await publish("old", base);
    await run("add", "registry.json", "--all", "--yes");
    const old = JSON.parse(await read(LOCKFILE_NAME)).components;
    await publish("new", base);
    await write("button.ts", local);
    const args = ["update", "card", "button", "--exclude", "extra", flag];
    expect((await json(...args, "--dry-run")).components).toMatchObject([{ name: "card" }]);
    expect((await json("cache", "list")).entries).toEqual([]);
    await run(...args, "--yes");
    expect((await snapshots()).map((f) => f.content).sort()).toEqual([base, "theme", "new"].sort());
    const after = JSON.parse(await read(LOCKFILE_NAME)).components;
    for (const name of ["theme", "button", "extra"]) expect(after[name]).toEqual(old[name]);
    expect(await read("button.ts")).toBe(local);
    await publish("new", incoming);
    await run("update", "button", "--merge", "--yes");
    expect(await read("button.ts")).toBe(merged);
  },
  15000,
);

it("stops the batch if any merge is ambiguous, including unattended updates", async () => {
  await registry(base, { "title.ts": base });
  await add("--save-base");
  await write("card.ts", local);
  await write("title.ts", local);
  const old = await read(LOCKFILE_NAME);
  await registry(incoming, { "title.ts": "overlap\nunchanged\nend\n" });
  expect((await preview()).details).toEqual([
    { path: "card.ts", action: "merge" },
    { path: "title.ts", action: "conflict", mergeIssue: "overlap" },
  ]);
  await expect(run("update", "--yes", "--merge")).rejects.toThrow(/title.ts \(overlapping edits\)/);
  expect(await read("card.ts")).toBe(local);
  expect(await read("title.ts")).toBe(local);
  expect(await read(LOCKFILE_NAME)).toBe(old);
  await expect(read(JOURNAL_NAME)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await snapshots()).map((f) => f.content)).toEqual([base]);
}, 15000);

it("requires a valid base matching both the cache checksum and the lockfile", async () => {
  await add("--save-base");
  await write("card.ts", local);
  await registry(incoming);
  const [{ file, name }] = await snapshots();
  const wrong = "other\nunchanged\nend\n";
  await writeFile(file, computeHash(name + "\n" + wrong) + "\n" + wrong);
  expect((await preview()).details[0].mergeIssue).toBe("missing_base");
  await writeFile(file, "corrupt");
  await expect(run("update", "--merge", "--all")).rejects.toThrow(/no verified merge base/);
  await run("cache", "clean", "--yes");
  expect((await preview()).details[0].mergeIssue).toBe("missing_base");
  expect((await json("cache", "list")).entries).toEqual([]);
  expect(await read("card.ts")).toBe(local);
}, 15000);

it("never guesses how to merge untracked, deleted or binary files", async () => {
  await registry(base, { "deleted.ts": base });
  await add("--save-base");
  await write("card.ts", Buffer.from([0xff, 0x41]));
  await rm(path.join(cwd, "deleted.ts"));
  await write("new.ts", local);
  await registry(incoming, { "deleted.ts": incoming, "new.ts": incoming });
  expect((await preview()).details).toEqual([
    { path: "card.ts", action: "conflict", mergeIssue: "unsupported" },
    { path: "deleted.ts", action: "conflict", mergeIssue: "deleted" },
    { path: "new.ts", action: "conflict", mergeIssue: "untracked" },
  ]);
  await expect(run("update", "--merge", "--all")).rejects.toThrow(/conflict/);
  expect(await readFile(path.join(cwd, "card.ts"))).toEqual(Buffer.from([0xff, 0x41]));
  await expect(read("deleted.ts")).rejects.toMatchObject({ code: "ENOENT" });
  expect(await read("new.ts")).toBe(local);
}, 15000);

it("recovers the customized file when a process exits between merge and lockfile commit", async () => {
  await add("--save-base");
  await write("card.ts", local);
  await registry(incoming);
  const old = await read(LOCKFILE_NAME);
  await write(
    "stop.mjs",
    [
      'import fs from "node:fs/promises";',
      'import {syncBuiltinESMExports} from "node:module";',
      "const rename = fs.rename;",
      'fs.rename = async (from,to) => { await rename(from,to); if (to.endsWith("card.ts")) process.exit(83) };',
      "syncBuiltinESMExports();",
    ].join("\n"),
  );
  const stopped = await execa(
    process.execPath,
    ["--import", "./stop.mjs", bin, "update", "--merge", "--yes"],
    {
      cwd,
      env: { REGPICK_CACHE_DIR: cache },
      reject: false,
    },
  );
  expect(stopped.exitCode, stopped.stderr).toBe(83);
  expect(await read("card.ts")).toBe(merged);
  expect(JSON.parse(await read(JOURNAL_NAME)).backups[0].after).toBe(computeHash(merged));
  await run("init", "--yes");
  expect(await read("card.ts")).toBe(local);
  expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual(JSON.parse(old));
  await run("update", "--merge", "--yes");
  expect(await read("card.ts")).toBe(merged);
}, 15000);

it("explains the scope of a clean check and separates pending changes from blocked updates", async () => {
  await add();
  const check = () => run("update", "--check");
  const clean = (await check()).stdout;
  expect(clean).toContain("Checked 1 component across 1 registry");
  expect(clean).toContain("regpick doctor");
  await registry(incoming);
  await expect(check()).rejects.toThrow(/Updates available/);
  await write("card.ts", local);
  await expect(check()).rejects.toThrow(/Update blocked by 1 file conflict/);
  await expect(run("update", "--merge", "--check")).rejects.toThrow(/Missing verified merge bases/);
  expect(await read("card.ts")).toBe(local);
}, 15000);

it("groups conflict remedies once in text previews without changing JSON or check exit codes", async () => {
  await registry(base, { "other.ts": base, "deleted.ts": base });
  await add();
  await registry(incoming, { "other.ts": incoming, "deleted.ts": incoming });
  await write("card.ts", local);
  await write("other.ts", local);
  await rm(path.join(cwd, "deleted.ts"));
  const lock = await read(LOCKFILE_NAME);
  const { stdout, stderr } = await run("update", "--merge", "--diff");
  const text = stdout + stderr;
  expect(text).toContain("Update blocked by 3 file conflicts.");
  expect(text).toContain("Preview complete. No changes applied.");
  expect(text).toContain("Missing verified merge bases for 2 files.");
  expect(text.match(/regpick doctor --bases/g)).toHaveLength(1);
  expect(text).toContain("local deletion was intentional");
  const check = await execa(process.execPath, [bin, "update", "--merge", "--check"], {
    cwd,
    env: { REGPICK_CACHE_DIR: cache },
    reject: false,
  });
  expect(check.exitCode).toBe(1);
  expect((check.stdout + check.stderr).match(/regpick doctor --bases/g)).toHaveLength(1);
  const data = await json("update", "--merge", "--diff");
  expect(data.components[0].files.conflicts).toBe(3);
  expect(JSON.stringify(data)).not.toContain("regpick doctor --bases");
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await read("card.ts")).toBe(local);
  expect(await readdir(cwd)).not.toContain("deleted.ts");
}, 15000);
