import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { type RegpickLockfile } from "@/execution/lockfile/schema.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const run = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd, stdin: "ignore", timeout: 8000 });
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const lock = async (): Promise<RegpickLockfile> => JSON.parse(await read(LOCKFILE_NAME));
const item = (
  name: string,
  version: string,
  registryDependencies: string[] = [],
  target = name + ".ts",
) => ({
  name,
  version,
  registryDependencies,
  files: [{ path: target, target, content: name + version }],
});
const manifest = (source: string, ...items: ReturnType<typeof item>[]) =>
  write(source, JSON.stringify({ items }));
const catalog = (version: string) =>
  manifest(
    "catalog/registry.json",
    item("button", version, ["label"]),
    item("label", "1", ["text"]),
    item("text", version),
    item("dialog", version),
    item("legacy", version),
  );
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-selective-"));
  await mkdir(path.join(cwd, "catalog"));
  await write(
    "regpick.config.json",
    JSON.stringify({ registry: { sources: { ui: "./catalog", other: "./other.json" } } }),
  );
  await catalog("1");
  await run("add", "ui", "--all", "--yes");
  await catalog("2");
  return () => rm(cwd, { recursive: true, force: true });
});

it("previews and applies explicit names and transitive dependencies through unchanged components", async () => {
  const before = await lock();
  const result = await execa(
    process.execPath,
    [bin, "update", "button", "dialog", "--check", "--json"],
    { cwd, reject: false },
  );
  expect(result.exitCode).toBe(1);
  expect(readResult(result.stdout)).toMatchObject({
    status: "updates_available",
    components: [
      { name: "text", currentVersion: "1", availableVersion: "2" },
      { name: "button", files: { modified: 1 } },
      { name: "dialog" },
    ],
  });
  expect(await lock()).toEqual(before);
  await run("update", "button", "dialog");
  expect(await read("text.ts")).toBe("text2");
  expect(await read("button.ts")).toBe("button2");
  expect(await read("dialog.ts")).toBe("dialog2");
  expect(await read("legacy.ts")).toBe("legacy1");
  const after = await lock();
  expect(after.components.legacy).toEqual(before.components.legacy);
  expect(after.components.label).toEqual(before.components.label);
  await run("update", "button", "--check");
  await expect(run("update", "legacy", "--check")).rejects.toThrow(/Updates available/);
}, 20000);

it("does not load an unrelated broken registry or require an excluded item upstream", async () => {
  await manifest("other.json", item("badge", "1"));
  await run("add", "other", "badge", "--yes");
  await write("other.json", "unavailable");
  await manifest(
    "catalog/registry.json",
    item("button", "2", ["label"]),
    item("label", "1", ["text"]),
    item("dialog", "2"),
  );
  await run("update", "--registry", "ui", "--exclude", "text,legacy", "--exclude=dialog");
  expect(await read("button.ts")).toBe("button2");
  expect(await read("text.ts")).toBe("text1");
  expect(await read("dialog.ts")).toBe("dialog1");
  expect(await read("legacy.ts")).toBe("legacy1");
  expect(await read("badge.ts")).toBe("badge1");
  await run("update", "dialog", "--yes");
  expect(await read("dialog.ts")).toBe("dialog2");
  await expect(run("update", "badge", "--check")).rejects.toThrow(/RegistryError/);
}, 20000);

it("requires a registry to disambiguate equal names and updates only the right owner", async () => {
  await manifest("other.json", item("button", "1", [], "second.ts"));
  await run("add", "other", "button", "--yes");
  await manifest("other.json", item("button", "3", [], "second.ts"));
  const state = await lock();
  await expect(run("update", "button", "--yes")).rejects.toThrow(/Choose one with --registry/);
  expect(await lock()).toEqual(state);
  await run("update", "button", "--registry", "other");
  expect(await read("second.ts")).toBe("button3");
  expect(await read("button.ts")).toBe("button1");
  await run("update", "--registry", path.resolve(cwd, "catalog/registry.json"), "--exclude=legacy");
  expect(await read("button.ts")).toBe("button2");
  expect(await read("legacy.ts")).toBe("legacy1");
  expect((await lock()).components["button#2"].version).toBe("3");
}, 20000);

it("reports an empty selection when every tracked component is excluded", async () => {
  await write("catalog/registry.json", "must not be loaded");
  const check = await run(
    "update",
    "--exclude",
    "button,label,text,dialog,legacy",
    "--check",
    "--json",
  );
  expect(readResult(check.stdout)).toMatchObject({
    status: "up_to_date",
    reason: "no_selection",
    components: [],
  });
});

it("rejects unknown scopes and contradictory names before committing any changes", async () => {
  const before = await lock();
  for (const args of [
    ["button", "typo"],
    ["--registry=unknown"],
    ["--exclude=typo"],
    ["button", "--exclude=button"],
  ]) {
    await expect(run("update", ...args, "--yes")).rejects.toThrow(/ValidationError/);
  }
  expect(await lock()).toEqual(before);
  expect(await read("button.ts")).toBe("button1");
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
}, 15000);

it("preserves excluded local changes and never bypasses conflict protection on selected files", async () => {
  await write("legacy.ts", "local legacy");
  await write("dialog.ts", "my edits");
  await expect(run("update", "dialog", "--yes")).rejects.toThrow(/conflict.*dialog.ts/);
  await run("update", "--exclude", "legacy", "--overwrite");
  expect(await read("legacy.ts")).toBe("local legacy");
  expect(await read("dialog.ts")).toBe("dialog2");
  expect((await lock()).components.legacy.version).toBe("1");
}, 15000);

it("never satisfies an excluded new dependency with a component from a different registry", async () => {
  await manifest("other.json", item("badge", "1"));
  await run("add", "other", "badge", "--yes");
  await manifest(
    "other.json",
    item("badge", "2", ["text"]),
    item("text", "2", [], "other-text.ts"),
  );
  await expect(run("update", "badge", "--exclude=text", "--yes")).rejects.toThrow(
    /Excluded component text/,
  );
  expect(await read("badge.ts")).toBe("badge1");
  expect(await readdir(cwd)).not.toContain("other-text.ts");
}, 15000);

it("blocks cycles created by combining two valid releases and allows updating both items", async () => {
  const before = await lock();
  await manifest("catalog/registry.json", item("text", "2", ["label"]), item("label", "2"));
  await run("validate", "ui");
  const args = ["update", "text", "--exclude=label"];
  const preview = await execa(process.execPath, [bin, ...args, "--check", "--json"], {
    cwd,
    reject: false,
  });
  expect(preview.exitCode).toBe(1);
  expect(readResult(preview.stdout)).toMatchObject({
    status: "error",
    error: { code: "ValidationError", message: expect.stringContaining("text -> label -> text") },
  });
  await expect(run(...args, "--yes")).rejects.toThrow(/text -> label -> text/);
  expect(await lock()).toEqual(before);
  expect(await read("text.ts")).toBe("text1");
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  await run("update", "text");
  expect(await read("text.ts")).toBe("text2");
  expect(await read("label.ts")).toBe("label2");
  await run("doctor");
}, 20000);

it("diagnoses previously recorded cycles without blocking unrelated updates or repairs", async () => {
  const state = await lock();
  state.components.text = { ...state.components.text, registryDependencies: ["label"] };
  await write(LOCKFILE_NAME, JSON.stringify(state));
  const doctor = await execa(process.execPath, [bin, "doctor", "--json"], { cwd, reject: false });
  expect(doctor.exitCode).toBe(1);
  expect(readResult(doctor.stdout)).toMatchObject({
    status: "issues_found",
    issues: [
      {
        code: "dependency_cycle",
        source: "catalog/registry.json",
        cycle: ["text", "label", "text"],
      },
    ],
  });
  await run("update", "dialog");
  expect(await read("dialog.ts")).toBe("dialog2");
  await run("update", "label");
  await run("doctor");
}, 15000);

it("checks dependencies of the installed version kept by an exclusion", async () => {
  const state = await lock();
  state.components.label = { ...state.components.label, registryDependencies: ["ghost"] };
  await write(LOCKFILE_NAME, JSON.stringify(state));
  await expect(run("update", "button", "--exclude=label", "--yes")).rejects.toThrow(
    /label requires "ghost"/,
  );
  expect(await lock()).toEqual(state);
  expect(await read("button.ts")).toBe("button1");
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
});

it("reports distinct package owner keys for equal names across registries", async () => {
  const button = (version: string, range: string, target: string) => ({
    ...item("button", version, [], target),
    dependencies: ["tokens@" + range],
    devDependencies: ["tokens@" + range],
  });
  await manifest("catalog/registry.json", button("2", "^1", "button.ts"));
  await run("update", "button", "--registry", "ui", "--offline", "--yes");
  await manifest("other.json", button("1", "^1", "second.ts"));
  await run("add", "other", "button", "--offline", "--yes");
  const before = await lock();
  await manifest("other.json", button("2", "^2", "second.ts"));
  const result = await run("conflicts", "update", "--registry", "other", "--json", "--offline");
  expect(readResult(result.stdout)).toMatchObject({
    total: 1,
    conflicts: [
      { kind: "package", name: "tokens", reason: "incompatible", owners: ["button", "button#2"] },
    ],
  });
  expect(await lock()).toEqual(before);
}, 20000);

it("requires evidence for retained transitive dependencies and can repair it with a scoped update", async () => {
  const state = await lock();
  const text = state.components.text;
  state.components.text = { ...text, registryDependencies: undefined };
  const raw = JSON.stringify(state);
  await write(LOCKFILE_NAME, raw);
  const args = ["update", "button", "--exclude", "label"];
  const check = await execa(process.execPath, [bin, ...args, "--check", "--json"], {
    cwd,
    reject: false,
  });
  expect(check.exitCode).toBe(1);
  expect(readResult(check.stdout)).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: { unverifiedComponents: [{ name: "text", source: text.source }] },
    },
  });
  await expect(run(...args, "--yes")).rejects.toThrow(/Cannot verify registry dependencies.*text/);
  expect(await read(LOCKFILE_NAME)).toBe(raw);
  expect(await read("button.ts")).toBe("button1");
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  await run("update", "dialog", "--yes");
  expect((await lock()).components.text.registryDependencies).toBeUndefined();
  await run("update", "text", "--yes");
  expect((await lock()).components.text.registryDependencies).toEqual([]);
  await run(...args, "--yes");
  expect(await read("button.ts")).toBe("button2");
}, 20000);

it("does not add a competing identity for a component whose registry is unknown", async () => {
  const state = await lock();
  state.components.legacy = { ...state.components.legacy, source: undefined };
  const raw = JSON.stringify(state);
  await write(LOCKFILE_NAME, raw);
  const inspect = async (...args: string[]) => {
    const result = await execa(process.execPath, [bin, ...args, "--json"], { cwd, reject: false });
    expect(result.exitCode).toBe(1);
    return readResult(result.stdout);
  };
  const component = { name: "legacy", source: null };
  expect(await inspect("doctor")).toMatchObject({
    issues: [{ code: "missing_source", component }],
  });
  expect(await inspect("update", "legacy", "--check")).toMatchObject({
    status: "error",
    error: { code: "ValidationError", details: { unverifiedComponents: [component] } },
  });
  await manifest("other.json", item("legacy", "2", [], "second.ts"));
  await expect(run("add", "other", "legacy", "--yes")).rejects.toThrow(
    /Missing registry source.*legacy/,
  );
  expect(await read(LOCKFILE_NAME)).toBe(raw);
  expect(await readdir(cwd)).not.toContain("second.ts");
  await run("update", "dialog", "--yes");
  expect(await read("dialog.ts")).toBe("dialog2");
}, 15000);
