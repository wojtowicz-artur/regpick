import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const entry = path.resolve("dist/index.mjs");
let cwd: string;
const cli = (...args: string[]) => execa("node", [entry, ...args], { cwd });
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (value: string, dependencies: string[] = []) =>
  write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          files: [{ path: "button.ts", target: "button.ts", content: value }],
          dependencies,
        },
      ],
    }),
  );
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-preview-"));
  await manifest("original\n");
  return () => rm(cwd, { force: true, recursive: true });
});

it("previews add without running package commands, recovering or writing", async () => {
  await manifest("original\n", ["demo"]);
  await write(JOURNAL_NAME, "incomplete");
  await write("regpick.mjs", `export default {install:{packageManager:"unavailable"}}`);
  const files = await readdir(cwd);
  const preview = await cli("add", "registry.json", "button", "--dry-run", "--yes");
  expect(preview.stdout).toMatch(/create +button.ts/);
  expect(preview.stdout).toContain("dependency demo");
  expect(await readdir(cwd)).toEqual(files);
  expect(await read(JOURNAL_NAME)).toBe("incomplete");
});

it("shows unified diffs, exits nonzero for pending changes and preserves state", async () => {
  await cli("add", "registry.json", "button", "--yes");
  await cli("update", "--check");
  const original = await read(LOCKFILE_NAME);
  await write("button.ts", "local\n");
  await manifest("upstream\n");
  const preview = await cli("update", "--diff");
  expect(preview.stdout).toMatch(/conflict +button.ts/);
  expect(preview.stdout).toContain("-local\n+upstream");
  await expect(cli("update", "--check")).rejects.toThrow(/Updates available/);
  expect(await read(LOCKFILE_NAME)).toBe(original);
  expect(await read("button.ts")).toBe("local\n");
}, 15000);

it("distinguishes local modifications, missing files and interrupted installs offline", async () => {
  await cli("add", "registry.json", "button", "--yes");
  await write("registry.json", "invalid");
  expect((await cli("status")).stdout).toMatch(/clean +button.ts/);
  await write("button.ts", "edited");
  expect((await cli("status")).stdout).toMatch(/modified +button.ts/);
  await cli("doctor");
  await rm(path.join(cwd, "button.ts"));
  expect((await cli("status")).stdout).toMatch(/missing +button.ts/);
  await write(JOURNAL_NAME, "pending");
  await expect(cli("doctor")).rejects.toThrow(/2 project issue/);
  expect(await read(JOURNAL_NAME)).toBe("pending");
}, 15000);
