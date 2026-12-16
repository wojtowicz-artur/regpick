import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { openProject, type ProjectReference, type ProjectPlan } from "@/config.js";
import { openWriter } from "@/write.js";
import { summarizeUpdate } from "@/review.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { interruptAfter } from "../helpers/interrupt.js";

const bin = path.resolve("dist/index.mjs");
let cwd: string;
const registry = "./registry.json";
const file = "theme.json";
const original =
  '\uFEFF{\r\n  "private": "do not print",\r\n  "theme": {\r\n    "local": 1.00\r\n  }\r\n}\r\n';
const config = { install: { jsonTargets: [file] } };
const write = (file: string, value: unknown) =>
  writeFile(path.join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const run = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd, reject: false });
const item = (name: string, radius = 8) => ({
  name,
  type: "registry:file",
  files: [{ path: name + ".ts", content: "export const id = 1;" }],
  jsonProperties: [
    { path: file, pointer: "/theme/radius", value: radius },
    { path: file, pointer: "/theme/active", value: true },
    { path: file, pointer: "/fallback", value: null },
    { path: file, pointer: "/theme/accent", value: "blue" },
  ],
});
const manifest = (radius = 8) =>
  write(registry, { items: [item("button", radius), item("card", radius)] });
const options = () => ({ cwd, offline: true });
const plan = (kind: "add" | "remove" | "track" | "update", ...components: string[]) =>
  openProject(options()).plan({ kind, registry, components }, { diff: true });
const apply = (ref: ProjectReference) =>
  openWriter(options()).apply(ref, { project: true, packages: "deny" });
function ready(result: ProjectPlan) {
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result;
}
async function commit(kind: "add" | "remove" | "track" | "update", ...components: string[]) {
  const { ref, view } = ready(await plan(kind, ...components));
  const result = await apply(ref);
  expect(result, JSON.stringify(result)).toMatchObject({ status: "applied" });
  return view;
}
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-properties-"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  await write("regpick.config.json", config);
  await write(file, original);
  await manifest();
  return () => {
    vi.unstubAllEnvs();
    return rm(cwd, { recursive: true, force: true });
  };
});

it("previews only the claimed members and releases the final owner byte-for-byte", async () => {
  const preview = ready(await plan("add", "button"));
  expect(preview.view.jsonProperties).toHaveLength(4);
  expect(preview.view.jsonProperties?.[0]).toMatchObject({
    path: file,
    pointer: "/theme/radius",
    action: "create",
    owners: ["button"],
    diff: "+ 8",
  });
  expect(JSON.stringify(preview)).not.toContain("do not print");
  expect(await read(file)).toBe(original);
  expect(await apply(preview.ref)).toMatchObject({ status: "applied" });
  const once = await read(file);
  expect(once).toContain('"local": 1.00,\r\n    "radius": 8');
  expect(JSON.parse(once.slice(1))).toMatchObject({
    theme: { active: true, radius: 8, accent: "blue" },
    fallback: null,
  });
  const lock = await read(LOCKFILE_NAME);
  expect(JSON.parse(lock)).toMatchObject({
    lockfileVersion: 5,
    components: {
      button: {
        jsonProperties: expect.arrayContaining([expect.objectContaining({ managed: true })]),
      },
    },
  });
  expect(await plan("add", "button")).toMatchObject({ status: "unchanged" });
  expect(await plan("update", "button")).toMatchObject({ status: "unchanged" });
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect((await commit("add", "card")).jsonProperties?.[0]).toMatchObject({
    action: "share",
    owners: ["button", "card"],
  });
  expect((await commit("remove", "button")).jsonProperties?.[0]).toMatchObject({
    action: "release",
    owners: ["card"],
  });
  expect(await read(file)).toBe(once);
  expect((await commit("remove", "card")).jsonProperties?.[0]).toMatchObject({
    action: "delete",
    owners: [],
  });
  expect(await read(file)).toBe(original);
  expect(JSON.parse(await read(LOCKFILE_NAME))).toMatchObject({
    lockfileVersion: 5,
    components: {},
  });
});

it("checks excluded owners and counts one document write for a coordinated update", async () => {
  await commit("add", "button", "card");
  await manifest(10);
  expect(await plan("update", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("Conflicting jsonProperties") },
  });
  const update = ready(await plan("update", "button", "card"));
  expect(update.view.jsonProperties?.[0]).toMatchObject({ action: "replace", diff: "- 8\n+ 10" });
  expect(summarizeUpdate(update.view)).toMatchObject({
    writes: 1,
    components: 2,
    outcome: "ready",
  });
  expect(await apply(update.ref)).toMatchObject({ status: "applied" });
  expect(await read(file)).toContain('"radius": 10');
  await write(registry, {
    items: ["button", "card"].map((name) => ({ ...item(name), jsonProperties: [] })),
  });
  await commit("update", "button", "card");
  expect(await read(file)).toBe(original);
});

it("refuses stale approvals when any bytes in the document changed", async () => {
  for (const kind of ["add", "update", "remove"] as const) {
    if (kind === "update") await manifest(10);
    const { ref } = ready(await plan(kind, "button"));
    const before = await read(file);
    await write(file, before + " ");
    expect(await apply(ref)).toMatchObject({ status: "stale" });
    expect(await read(file)).toBe(before + " ");
    await write(file, before);
    expect(await apply(ref)).toMatchObject({ status: "applied" });
  }
});

it("keeps local edits on removal, refuses overwrite and reports drift", async () => {
  await commit("add", "button");
  const edited = (await read(file)).replace('"radius": 8', '"radius": 8.00');
  await write(file, edited);
  const report = JSON.parse((await run("doctor", "--json")).stdout);
  expect(report.issues).toContainEqual({
    code: "json_property_drift",
    path: file,
    pointer: "/theme/radius",
    owners: ["button"],
  });
  await manifest(11);
  const result = await run("update", "--overwrite", "--yes");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr + result.stdout).toContain("Local JSON conflicts");
  expect(await read(file)).toBe(edited);
  expect((await commit("remove", "button")).jsonProperties?.[0]).toMatchObject({
    action: "keep_modified",
  });
  expect(await read(file)).toContain('"radius": 8.00');
});

it("requires a project allowlist and explicit non-interactive approval", async () => {
  await write("regpick.config.json", {});
  expect(await plan("add", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("install.jsonTargets") },
  });
  await write("regpick.config.json", config);
  const result = await run("add", registry, "button");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr + result.stdout).toContain("--yes");
  expect(await read(file)).toBe(original);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("does not adopt pre-existing values or create missing properties during track", async () => {
  await mkdir(path.join(cwd, "src/components/ui"), { recursive: true });
  await write("src/components/ui/button.ts", item("button").files[0].content);
  expect(await plan("track", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("matching jsonProperties") },
  });
  const existing = JSON.stringify({
    theme: { radius: 8, active: true, accent: "blue" },
    fallback: null,
  });
  await write(file, existing);
  const track = await commit("track", "button");
  expect(track.jsonProperties?.every((c) => c.action === "keep_existing")).toBe(true);
  await commit("remove", "button");
  expect(await read(file)).toBe(existing);
});

it.each([
  '{"theme":{},"th\\u0065me":{}}',
  '{"theme":[]}',
  '{"theme":{},}',
  '{"theme":{/* hi */}}',
  "{}",
  "[]",
])("refuses malformed or ambiguous target %s", async (input) => {
  await write(file, input);
  expect(await plan("add", "button")).toMatchObject({ status: "error" });
  expect(await read(file)).toBe(input);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("rejects duplicated, conflicting and overlapping requirements before reading a target", async () => {
  const base = item("button");
  const extra = base.jsonProperties[0];
  await rm(path.join(cwd, file));
  for (const [pointer, phrase] of [
    ["/theme/radius", "Duplicate"],
    ["/theme", "Overlapping"],
    ["/theme/radius/small", "Overlapping"],
  ]) {
    await write(registry, {
      items: [{ ...base, jsonProperties: [...base.jsonProperties, { ...extra, pointer }] }],
    });
    const result = await run("validate", registry, "--json");
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toContain(phrase + " jsonProperties");
    expect(await plan("add", "button")).toMatchObject({
      status: "error",
      error: { message: expect.stringContaining(phrase) },
    });
  }
  await write(registry, { items: [base, item("card", 10)] });
  expect((await run("validate", registry, "--json")).stdout).toContain(
    "Conflicting jsonProperties",
  );
  await manifest();
  const valid = await run("validate", registry, "--json");
  expect(valid.exitCode, valid.stdout).toBe(0);
  expect(await plan("add", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("existing project JSON") },
  });
});

it("blocks whole-file writes over a retained property owner", async () => {
  await commit("add", "button");
  const before = await read(file);
  await write(registry, {
    items: [{ name: "other", files: [{ path: file, target: file, content: "{}" }] }],
  });
  expect(
    await openProject(options()).plan({
      kind: "add",
      registry,
      components: ["other"],
      overwrite: true,
    }),
  ).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("entire file") },
  });
  expect(await read(file)).toBe(before);
});

it.skipIf(process.platform === "win32")(
  "refuses a symlink even when both paths are inside the project",
  async () => {
    await write("other.json", original);
    await rm(path.join(cwd, file));
    await symlink("other.json", path.join(cwd, file));
    expect(await plan("add", "button")).toMatchObject({ status: "error" });
    expect(await read("other.json")).toBe(original);
  },
);

it.each([
  { path: "../data.json" },
  { path: "package.json" },
  { path: "app/package.json" },
  { path: "node_modules/pkg/data.json" },
  { path: "regpick.lock.json" },
  { path: "components.json" },
  { pointer: "/theme/__proto__" },
  { pointer: "/constructor/name" },
  { pointer: "/a/0" },
  { pointer: "" },
  { value: ["a"] },
  { value: { a: 1 } },
])("rejects an unsafe or unsupported member %j", async (fields) => {
  const base = item("button");
  await write(registry, {
    items: [{ ...base, jsonProperties: [{ ...base.jsonProperties[0], ...fields }] }],
  });
  expect(await plan("add", "button")).toMatchObject({ status: "error" });
  expect(await read(file)).toBe(original);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("refuses a downgraded lockfile carrying property claims", async () => {
  await commit("add", "button");
  const before = await read(file);
  await write(LOCKFILE_NAME, { ...JSON.parse(await read(LOCKFILE_NAME)), lockfileVersion: 4 });
  expect(await plan("remove", "button")).toMatchObject({ status: "error" });
  expect(await read(file)).toBe(before);
});

it("supports a property-only component and binds a CLI update to the exact approved document", async () => {
  const single = async (radius: number) =>
    write(registry, { items: [{ ...item("theme", radius), files: [] }] });
  await single(1);
  const added = await run("add", registry, "theme", "--yes");
  expect(added.exitCode, added.stderr).toBe(0);
  expect(added.stdout).toContain("/theme/radius");
  await single(2);
  const result = await run("update", "--diff", "--json");
  const { planId, jsonProperties } = JSON.parse(result.stdout);
  expect(planId).toBeTruthy();
  expect(jsonProperties[0]).toMatchObject({ diff: "- 1\n+ 2" });
  expect(result.stdout).not.toContain("do not print");
  const before = await read(file);
  await write(file, before + " ");
  const outdated = await run("update", "--expect-plan", planId, "--yes");
  expect(outdated.exitCode).not.toBe(0);
  expect(await read(file)).toBe(before + " ");
  await write(file, before);
  const updated = await run("update", "--expect-plan", planId, "--yes");
  expect(updated.exitCode, updated.stderr).toBe(0);
  expect(await read(file)).toContain('"radius": 2');
  await commit("remove", "theme");
  expect(await read(file)).toBe(original);
});
it.each(["add", "update", "remove"] as const)(
  "recovers one shared JSON backup after interrupted %s",
  async (kind) => {
    if (kind !== "add") await commit("add", "button", "card");
    if (kind === "update") {
      await manifest(12);
    }
    const before = await read(file);
    const lock = kind !== "add" ? await read(LOCKFILE_NAME) : undefined;
    await write("interrupt.mjs", interruptAfter(kind === "add" ? file : LOCKFILE_NAME));
    const args =
      kind === "add"
        ? ["add", registry, "button", "card", "--offline"]
        : kind === "update"
          ? ["update", "--offline"]
          : ["remove", "button", "card"];
    const crash = await execa(
      process.execPath,
      ["--import", "./interrupt.mjs", bin, ...args, "--yes"],
      { cwd, reject: false },
    );
    expect(crash.exitCode, crash.stderr).toBe(86);
    const journal = JSON.parse(await read(JOURNAL_NAME));
    expect(journal.backups.filter((entry: { path: string }) => entry.path === file)).toHaveLength(
      1,
    );
    expect(await read(file)).not.toBe(before);
    const recovered = await run("init", "--yes");
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    expect(await read(file)).toBe(before);
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
    if (lock) {
      expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual(JSON.parse(lock));
      expect(await read("src/components/ui/button.ts")).toBe(item("button").files[0].content);
    } else expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  },
);

it("keeps local lockfile extensions with their JSON pointer when claims change order", async () => {
  await commit("add", "button");
  const lock = JSON.parse(await read(LOCKFILE_NAME));
  lock.components.button.jsonProperties[0].custom = { note: "local annotation" };
  await write(LOCKFILE_NAME, lock);
  const updated = item("button", 12);
  updated.jsonProperties.reverse();
  await write(registry, { items: [updated] });
  const preview = ready(await plan("update", "button"));
  expect(JSON.stringify(preview)).not.toContain("local annotation");
  expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual(lock);
  expect(await apply(preview.ref)).toMatchObject({ status: "applied" });
  const saved = JSON.parse(await read(LOCKFILE_NAME)).components.button.jsonProperties;
  expect(saved.filter((claim: { custom?: unknown }) => claim.custom)).toEqual([
    expect.objectContaining({
      pointer: "/theme/radius",
      value: 12,
      managed: true,
      custom: { note: "local annotation" },
    }),
  ]);
});

it("imports v4, updates CSS and JSON together and keeps v5 after the last JSON owner leaves", async () => {
  await mkdir(path.join(cwd, "r"));
  await write("components.json", {
    tailwind: { css: "./globals.css", cssVariables: true },
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@acme": "r/{name}.json" },
  });
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
  await write("globals.css", ":root {}");
  const theme = (radius: string) =>
    write("r/box.json", {
      name: "box",
      type: "registry:ui",
      files: [{ type: "registry:ui", path: "ui/box.tsx", content: "export const id = 1" }],
      cssVars: { light: { radius } },
    });
  await theme("4px");
  const box = ready(
    await openProject(options()).plan({ kind: "add", registry: "@acme", components: ["box"] }),
  );
  expect(await apply(box.ref)).toMatchObject({ status: "applied" });
  const v4 = JSON.parse(await read(LOCKFILE_NAME));
  expect(v4.lockfileVersion).toBe(5);
  // Simulate a compatible CSS-only project from an earlier writer.
  v4.lockfileVersion = 4;
  const owner = Object.keys(v4.components)[0];
  v4.components[owner].cssVariables[0].custom = { note: "original token" };
  await write(LOCKFILE_NAME, v4);
  await commit("add", "button");
  const v5 = JSON.parse(await read(LOCKFILE_NAME));
  expect(v5.lockfileVersion).toBe(5);
  expect(v5.components[owner]).toEqual(v4.components[owner]);
  await manifest(12);
  await theme("12px");
  const both = ready(await openProject(options()).plan({ kind: "update" }, { diff: true }));
  expect(both.view.cssVariables?.[0]).toMatchObject({ action: "replace" });
  expect(both.view.jsonProperties?.[0]).toMatchObject({ action: "replace" });
  expect(summarizeUpdate(both.view)).toMatchObject({ writes: 2, components: 2, outcome: "ready" });
  expect(await apply(both.ref)).toMatchObject({ status: "applied" });
  await commit("remove", "button");
  const restored = JSON.parse(await read(LOCKFILE_NAME));
  expect(restored.lockfileVersion).toBe(5);
  expect(restored.components[owner].cssVariables[0]).toMatchObject({
    name: "--radius",
    value: "12px",
    managed: true,
    custom: { note: "original token" },
  });
  expect(await read("globals.css")).toContain("--radius: 12px;");
  expect(await read(file)).toBe(original);
});

it("respects revocation on update without loading project configuration during inspection or removal", async () => {
  await commit("add", "button");
  await manifest(12);
  await write("regpick.config.json", {});
  expect(await plan("update", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("jsonTargets") },
  });
  await rm(path.join(cwd, "regpick.config.json"));
  await write("regpick.mjs", 'throw new Error("config loaded")');
  const inspection = await run("doctor", "--json");
  expect(inspection.exitCode, inspection.stdout).toBe(0);
  const removed = await run("remove", "button", "--yes");
  expect(removed.exitCode, removed.stderr).toBe(0);
  expect(await read(file)).toBe(original);
});

it("reports independent conflicts in the same JSON document together", async () => {
  const items = [item("button", 8), item("card", 10)].map((entry) => ({
    ...entry,
    jsonProperties: [
      ...entry.jsonProperties,
      { ...entry.jsonProperties[0], pointer: "/theme/spacing" },
    ],
  }));
  await write(registry, { items });
  const result = await run("validate", registry, "--json");
  expect(result.exitCode).not.toBe(0);
  expect(result.stdout).toContain("/theme/radius (button, card)");
  expect(result.stdout).toContain("/theme/spacing (button, card)");
});
