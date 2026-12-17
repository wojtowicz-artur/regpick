import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, text: string) => writeFile(path.join(cwd, file), text);
const item = (name: string, registryDependencies: string[] = [], dependencies: string[] = []) => ({
  name,
  registryDependencies,
  dependencies,
  files: [{ path: name + ".ts", target: name + ".ts", content: "from " + name }],
});
const manifest = (...items: unknown[]) => write("registry.json", JSON.stringify({ items }));
const run = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd, timeout: 8000 });
const preview = async (...names: string[]) =>
  readResult((await run("add", "registry.json", ...names, "--dry-run", "--json")).stdout);
const add = (...names: string[]) => run("add", "registry.json", ...names, "--yes");
const doctor = async () => readResult((await run("doctor", "--json")).stdout);
const lock = async () => JSON.parse(await read(LOCKFILE_NAME)).components;
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-skip-"));
  await write(
    "regpick.config.json",
    JSON.stringify({ install: { overwritePolicy: "skip", packageManager: "not-installed" } }),
  );
  return () => rm(cwd, { recursive: true, force: true });
});

it("drops orphaned files and package-only dependencies when skipping every file of a root", async () => {
  await manifest(item("toolbar", ["button"]), item("button", ["helper"]), {
    name: "helper",
    dependencies: ["unused"],
    files: [],
  });
  await write("toolbar.ts", "custom");
  const files = await readdir(cwd);
  expect(await preview("toolbar")).toMatchObject({
    components: [],
    skipped: ["toolbar.ts"],
    reason: "no_selection",
    packages: { dependencies: [] },
  });
  await add("toolbar");
  expect(await readdir(cwd)).toEqual(files);
  expect(await read("toolbar.ts")).toBe("custom");
});

it("keeps explicitly selected and shared dependencies of the remaining components", async () => {
  await manifest(
    item("toolbar", ["button", "exclusive", "theme"]),
    item("button", ["helper"]),
    item("helper"),
    item("exclusive", [], ["unused"]),
    item("theme"),
    item("dialog", ["theme"]),
  );
  await write("toolbar.ts", "custom");
  const names = ["toolbar", "button", "dialog"];
  const plan = await preview(...names);
  expect(plan.components.map((c: { name: string }) => c.name).sort()).toEqual([
    "button",
    "dialog",
    "helper",
    "theme",
  ]);
  expect(plan.packages.dependencies).toEqual([]);
  await add(...names);
  expect(Object.keys(await lock()).sort()).toEqual(["button", "dialog", "helper", "theme"]);
  expect(await readdir(cwd)).not.toContain("exclusive.ts");
  expect((await doctor()).issues).toEqual([]);
});

it("rejects a dependent whose only registry dependency was skipped and never installed", async () => {
  await manifest(item("toolbar", ["button"]), item("button"));
  await write("button.ts", "custom");
  const files = await readdir(cwd);
  const result = await execa(
    process.execPath,
    [bin, "add", "registry.json", "toolbar", "--dry-run", "--json"],
    { cwd, reject: false, timeout: 8000 },
  );
  expect(result.exitCode).toBe(1);
  expect(readResult(result.stdout)).toMatchObject({
    status: "error",
    error: { code: "ValidationError", message: expect.stringMatching(/skipped.*button/i) },
  });
  await expect(add("toolbar")).rejects.toThrow(/skipped.*button/i);
  const review = await run("add", "registry.json", "toolbar", "--overwrite", "--diff", "--json");
  expect(readResult(review.stdout).components[0].files.details[0].diff).toContain("-custom");
  expect(await readdir(cwd)).toEqual(files);
  expect(await read("button.ts")).toBe("custom");
});

it("does not satisfy a skipped dependency with a different registry's installation", async () => {
  const button = item("button");
  button.files[0].target = "other.ts";
  await write("other.json", JSON.stringify({ items: [button] }));
  await run("add", "other.json", "button", "--yes");
  await manifest(item("toolbar", ["button"]), item("button"));
  await write("button.ts", "custom");
  const before = await read(LOCKFILE_NAME);
  await expect(add("toolbar")).rejects.toThrow(/skipped.*button/i);
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect(await readdir(cwd)).not.toContain("toolbar.ts");
});

it("retains a skipped installed dependency without following new upstream requirements", async () => {
  await manifest(item("button", [], ["react@18"]));
  await write("package.json", JSON.stringify({ dependencies: { react: "18" } }));
  await add("button");
  const before = await lock();
  await write("button.ts", "custom");
  const button = item("button", ["unused"], ["react@19"]);
  await manifest(button, item("unused"), item("toolbar", ["button"], ["react@18"]));
  expect(await preview("toolbar")).toMatchObject({
    components: [{ name: "toolbar" }],
    skipped: ["button.ts"],
  });
  await add("toolbar");
  expect((await lock()).button).toEqual(before.button);
  expect(await read("button.ts")).toBe("custom");
  expect(await readdir(cwd)).not.toContain("unused.ts");
  expect((await doctor()).issues).toEqual([]);
  await manifest(button, item("unused"), item("dialog", ["button"], ["react@19"]));
  await expect(add("dialog")).rejects.toThrow(/button: 18/);
  expect(await readdir(cwd)).not.toContain("dialog.ts");
}, 15000);
