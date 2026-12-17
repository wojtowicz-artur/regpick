import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: unknown) =>
  writeFile(path.join(cwd, file), JSON.stringify(value));
// Leave the input pipe open so a prompt would block until the timeout.
const run = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], {
    cwd,
    stdin: "pipe",
    timeout: 4000,
    reject: false,
  });
const manifest = (content: string, dependencies: string[] = []) =>
  write("registry.json", {
    items: [
      {
        name: "button",
        dependencies,
        files: [{ path: "button.ts", target: "button.ts", content }],
      },
    ],
  });
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-script-"));
  await manifest("first");
  return () => rm(cwd, { recursive: true, force: true });
});

it.each([
  { args: ["add", "registry.json", "--yes"], hint: "--all" },
  { args: ["add", "registry.json", "--dry-run"], hint: "--all" },
  { args: ["add", "registry.json", "button"], hint: "--yes" },
])("rejects incomplete unattended adds before opening state for $args", async ({ args, hint }) => {
  await write(JOURNAL_NAME, "untouched");
  const result = await run(...args);
  expect(result.exitCode, result.stderr).toBe(1);
  expect(result.stderr).toContain(hint);
  expect(await read(JOURNAL_NAME)).toBe('"untouched"');
  expect((await readdir(cwd)).sort()).toEqual([JOURNAL_NAME, "registry.json"]);
});

it("requires a list source and preserves an existing init config without a prompt", async () => {
  const result = await run("list");
  expect(result.exitCode, result.stderr).toBe(1);
  expect(result.stderr).toContain("Specify a registry");
  const config = { registry: { sources: { ui: "registry.json" } } };
  await write("regpick.config.json", config);
  expect((await run("list")).stdout).toContain("button");
  const init = await run("init");
  expect(init.exitCode, init.stderr).toBe(0);
  expect(init.stdout).toContain("Skipped");
  expect(JSON.parse(await read("regpick.config.json"))).toEqual(config);
}, 15000);

it("stops a selected update before writing when new packages require permission", async () => {
  const add = await run("add", "registry.json", "button", "--yes");
  expect(add.exitCode, add.stderr).toBe(0);
  const original = await read(LOCKFILE_NAME);
  await manifest("second", ["missing-dep"]);
  const result = await run("update", "button");
  expect(result.exitCode, result.stderr).toBe(1);
  expect(result.stderr).toContain("--yes");
  expect(await read("button.ts")).toBe("first");
  expect(await read(LOCKFILE_NAME)).toBe(original);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  const offline = await run("update", "button", "--offline");
  expect(offline.exitCode, offline.stderr).toBe(0);
  expect(await read("button.ts")).toBe("second");
}, 15000);
