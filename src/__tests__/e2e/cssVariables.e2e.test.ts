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
const registry = "@acme";
const sheet = "globals.css";
const original =
  "\uFEFF/* private comment */\r\n:root {\r\n  /* leave alone */\r\n  --local: 5px\r\n}\r\n.dark {\r\n}\r\n";
const config = {
  tailwind: { css: "./globals.css", cssVariables: true },
  aliases: { components: "@/components", utils: "@/lib/utils" },
  registries: { "@acme": "r/{name}.json" },
};
const write = (file: string, value: unknown) =>
  writeFile(path.join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const run = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd, reject: false });
const item = (name: string, radius = "8px") => ({
  name,
  type: "registry:ui",
  files: [{ type: "registry:ui", path: "ui/" + name + ".tsx", content: "export const id = 1" }],
  cssVars: { light: { radius }, dark: { accent: "oklch(0.7 0.1 120 / 50%)" } },
});
const manifest = (name: string, radius?: string) =>
  write("r/" + name + ".json", item(name, radius));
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
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-css-"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  await mkdir(path.join(cwd, "r"));
  await write("components.json", config);
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
  await write(sheet, original);
  await manifest("button");
  await manifest("card");
  return () => {
    vi.unstubAllEnvs();
    return rm(cwd, { recursive: true, force: true });
  };
});

it.each([
  ["button", "card"],
  ["card", "button"],
])("shares declarations and releases %s before %s", async (first, last) => {
  const preview = ready(await plan("add", "button"));
  expect(preview.view.cssVariables).toMatchObject([
    {
      path: sheet,
      selector: ":root",
      name: "--radius",
      action: "create",
      owners: ["@acme/button"],
      diff: "+ --radius: 8px;",
    },
    { selector: ".dark", name: "--accent", action: "create" },
  ]);
  expect(await read(sheet)).toBe(original);
  expect(JSON.stringify(preview)).not.toContain("private comment");
  expect(await apply(preview.ref)).toMatchObject({ status: "applied" });
  const once = await read(sheet);
  expect(once).toBe(
    original
      .replace(":root {", ":root {\r\n  --radius: 8px;")
      .replace(".dark {", ".dark {\r\n  --accent: oklch(0.7 0.1 120 / 50%);"),
  );
  const lock = await read(LOCKFILE_NAME);
  expect(JSON.parse(lock).lockfileVersion).toBe(4);
  expect(await plan("add", "button")).toMatchObject({ status: "unchanged" });
  expect(await plan("update", "button")).toMatchObject({ status: "unchanged" });
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect((await commit("add", "card")).cssVariables?.[0]).toMatchObject({
    action: "share",
    owners: ["@acme/button", "@acme/card"],
  });
  expect(await read(sheet)).toBe(once);
  expect((await commit("remove", first)).cssVariables?.[0]).toMatchObject({
    action: "release",
    owners: ["@acme/" + last],
  });
  expect(await read(sheet)).toBe(once);
  expect((await commit("remove", last)).cssVariables?.[0]).toMatchObject({
    action: "delete",
    owners: [],
  });
  expect(await read(sheet)).toBe(original);
  expect(JSON.parse(await read(LOCKFILE_NAME))).toMatchObject({
    lockfileVersion: 3,
    components: {},
  });
});

it("checks excluded owners and counts one stylesheet write for a coordinated update", async () => {
  await commit("add", "button", "card");
  await manifest("button", "10px");
  await manifest("card", "10px");
  expect(await plan("update", "card")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("Conflicting cssVars") },
  });
  const result = ready(await plan("update", "button", "card"));
  expect(result.view.cssVariables?.[0]).toMatchObject({
    action: "replace",
    diff: "- --radius: 8px;\n+ --radius: 10px;",
  });
  expect(summarizeUpdate(result.view)).toMatchObject({
    writes: 1,
    components: 2,
    outcome: "ready",
  });
  expect(await apply(result.ref)).toMatchObject({ status: "applied" });
  expect((await read(sheet)).match(/--radius: 10px;/g)).toHaveLength(1);
  await write("r/card.json", { ...item("card"), cssVars: {} });
  await write("r/button.json", { ...item("button"), cssVars: {} });
  await commit("update", "card", "button");
  expect(await read(sheet)).toBe(original);
});

it("does not adopt matching declarations, including on track", async () => {
  const existing = ":root { --radius: 8px; }\n.dark { --accent: oklch(0.7 0.1 120 / 50%); }";
  await write(sheet, existing);
  await mkdir(path.join(cwd, "src/components/ui"), { recursive: true });
  await write("src/components/ui/button.tsx", item("button").files[0].content);
  const tracked = await commit("track", "button");
  expect(tracked.cssVariables?.[0]).toMatchObject({ action: "keep_existing" });
  await commit("add", "card");
  await commit("remove", "button", "card");
  expect(await read(sheet)).toBe(existing);
  await write(sheet, original);
  await write("src/components/ui/button.tsx", item("button").files[0].content);
  expect(await plan("track", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("matching cssVars") },
  });
  expect(await read(sheet)).toBe(original);
});

it("protects a local edit from overwrite and final removal, and reports drift", async () => {
  await commit("add", "button", "card");
  const edited = (await read(sheet)).replace("8px", "12px /* intentional */");
  await write(sheet, edited);
  const report = JSON.parse((await run("doctor", "--json")).stdout);
  expect(report.issues).toContainEqual(
    expect.objectContaining({ code: "css_variable_drift", name: "--radius" }),
  );
  await manifest("button", "14px");
  await manifest("card", "14px");
  const result = await openProject(options()).plan({ kind: "update", overwrite: true });
  expect(result).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("Local CSS conflicts") },
  });
  expect(await read(sheet)).toBe(edited);
  await commit("remove", "button");
  const release = await commit("remove", "card");
  expect(release.cssVariables?.[0]).toMatchObject({ action: "keep_modified" });
  expect(await read(sheet)).toBe(
    original.replace(":root {", ":root {\r\n  --radius: 12px /* intentional */;"),
  );
});

it("binds unrelated stylesheet bytes to add, update and remove approvals", async () => {
  for (const kind of ["add", "update", "remove"] as const) {
    if (kind === "update") await manifest("button", "3rem");
    const { ref } = ready(await plan(kind, "button"));
    const before = await read(sheet);
    await write(sheet, before + "/* unrelated */");
    expect(await apply(ref)).toMatchObject({ status: "stale" });
    expect(await read(sheet)).toBe(before + "/* unrelated */");
    await write(sheet, before);
    expect(await apply(ref)).toMatchObject({ status: "applied" });
  }
});

it.each([
  ":root {} :root {}",
  ":root, html {}",
  "@layer components { :root {} }",
  "@layer base.sub { :root {} }",
  "@layer base, components { :root {} }",
  "@media screen { @layer base { :root {} } }",
  "@layer base { @supports (display: flex) { :root {} } }",
  "@layer base { :root {} } :root {}",
  "@layer base { :root {} } @layer base { :root {} }",
  "@layer base { :root, html {} }",
  ":root { --radius: 8px; --radius: 8px; }",
  ":root { --radius: 1px !important; }",
  ":root { --radius: 9px; }",
  ":root { --ra\\64 ius: 8px; }",
  ":root { .other {} }",
  ":root {",
])("refuses ambiguous, conflicting or malformed CSS %s", async (root) => {
  const local = root + "\n.dark {}";
  await write(sheet, local);
  expect(await plan("add", "button")).toMatchObject({ status: "error" });
  expect(await read(sheet)).toBe(local);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it.each([
  "8px; color: red",
  "1px } .extra {",
  "url(private)",
  "calc(2rem",
  "red !important",
  "red/* comment */",
])("rejects unsafe values without echoing %s", async (value) => {
  await manifest("button", value);
  const result = await plan("add", "button");
  expect(result).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("cssVars") },
  });
  expect(JSON.stringify(result)).not.toContain(value);
});

it("refuses conflicts with whole-file ownership, including a previous installation", async () => {
  await mkdir(path.join(cwd, "src"));
  await write("components.json", { ...config, tailwind: { css: "src/globals.css" } });
  await write("src/globals.css", original);
  await commit("add", "button");
  await write("r/card.json", {
    name: "card",
    type: "registry:ui",
    files: [
      { type: "registry:file", path: "globals.css", target: "globals.css", content: "other" },
    ],
  });
  expect(
    await openProject(options()).plan({
      kind: "add",
      registry,
      components: ["card"],
      overwrite: true,
    }),
  ).toMatchObject({ status: "error", error: { message: expect.stringContaining("entire file") } });
});

it.skipIf(process.platform === "win32")(
  "refuses a stylesheet redirected through a symlink",
  async () => {
    await symlink(sheet, path.join(cwd, "linked.css"));
    await write("components.json", { ...config, tailwind: { css: "linked.css" } });
    expect(await plan("add", "button")).toMatchObject({
      status: "error",
      error: { message: expect.stringContaining("regular file") },
    });
  },
);

it.each(["add", "update", "remove"] as const)(
  "recovers one shared stylesheet backup after interrupted %s",
  async (kind) => {
    if (kind !== "add") await commit("add", "button", "card");
    if (kind === "update") {
      await manifest("button", "12px");
      await manifest("card", "12px");
    }
    const before = await read(sheet);
    const lock = kind !== "add" ? await read(LOCKFILE_NAME) : undefined;
    await write("interrupt.mjs", interruptAfter(kind === "add" ? sheet : LOCKFILE_NAME));
    const args =
      kind === "add"
        ? ["add", "@acme", "button", "card", "--offline"]
        : kind === "update"
          ? ["update", "--offline"]
          : ["remove", "@acme/button", "@acme/card"];
    const crash = await execa(
      process.execPath,
      ["--import", "./interrupt.mjs", bin, ...args, "--yes"],
      { cwd, reject: false },
    );
    expect(crash.exitCode, crash.stderr).toBe(86);
    const journal = JSON.parse(await read(JOURNAL_NAME));
    expect(journal.backups.filter((file: { path: string }) => file.path === sheet)).toHaveLength(1);
    expect(await read(sheet)).not.toBe(before);
    const recovered = await run("init", "--yes");
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    expect(await read(sheet)).toBe(before);
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
    if (lock) {
      expect(JSON.parse(await read(LOCKFILE_NAME))).toEqual(JSON.parse(lock));
      expect(await read("src/components/ui/button.tsx")).toBe(item("button").files[0].content);
    } else expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  },
);

it("packs the same variable inputs it validates and previews without installing", async () => {
  await commit("add", "button");
  const release = item("button", "0.625rem");
  await write("r/button.json", release);
  const index = { name: "acme", homepage: "https://example.org", items: [release] };
  await write("r/registry.json", index);
  const packed = await run("pack", "r", "--format", "shadcn");
  expect(packed.exitCode, packed.stderr).toBe(0);
  expect(JSON.parse(await read("release.json")).items[0].cssVars).toEqual(release.cssVars);
  const before = await read(sheet);
  const candidate = await openProject(options()).previewCandidate({
    candidate: "release.json",
    registry,
    diff: true,
  });
  expect(candidate).toMatchObject({
    status: "updates_available",
    cssVariables: [
      { action: "replace", diff: expect.stringContaining("0.625rem") },
      { action: "preserve" },
    ],
  });
  expect(await read(sheet)).toBe(before);
  await write("r/button.json", item("button"));
  const stale = await run("validate", "r", "--format", "shadcn", "--json");
  expect(stale.exitCode).toBe(1);
  expect(stale.stdout).toContain("cssVars");
  await write("r/button.json", release);
  const card = { ...item("card"), registryDependencies: ["@acme/button"] };
  await write("r/card.json", card);
  await write("r/registry.json", { ...index, items: [release, card] });
  const incompatible = await run("validate", "r", "--format", "shadcn", "--json");
  expect(incompatible.exitCode).toBe(1);
  expect(incompatible.stdout).toContain("Conflicting cssVars");
  const combined = await run("validate", "@acme", "--offline", "--json");
  expect(combined.stdout).toContain("Conflicting cssVars");
});

it("checks CLI approval after a CSS-only change, including edits outside managed declarations", async () => {
  const writeVariables = (radius: string) =>
    write("r/vars.json", {
      name: "vars",
      type: "registry:item",
      files: [],
      cssVars: { light: { radius } },
    });
  await writeVariables("8px");
  const installed = await run("add", "@acme/vars", "--yes", "--offline");
  expect(installed.exitCode, installed.stderr).toBe(0);
  await writeVariables("10px");
  const preview = await run("update", "--offline", "--diff", "--json");
  const { planId, cssVariables } = JSON.parse(preview.stdout);
  expect(cssVariables).toMatchObject([
    { action: "replace", diff: expect.stringContaining("10px") },
  ]);
  const plain = await run("update", "--offline", "--dry-run", "--json");
  expect(JSON.parse(plain.stdout)).toMatchObject({ planId });
  expect(plain.stdout).not.toContain("10px");
  const before = await read(sheet);
  const update = () => run("update", "--offline", "--expect-plan", planId, "--yes");
  await write(sheet, before + "/* another edit */");
  const stale = await update();
  expect(stale.exitCode).toBe(1);
  expect(stale.stderr).toContain("--expect-plan");
  expect(await read(sheet)).toBe(before + "/* another edit */");
  await write(sheet, before);
  const applied = await update();
  expect(applied.exitCode, applied.stderr).toBe(0);
  expect(await read(sheet)).toBe(before.replace("8px", "10px"));
});

it("keeps context-specific values independent when moving to another project stylesheet", async () => {
  await write("r/card.json", {
    ...item("card"),
    cssVars: { light: { radius: "2px" }, dark: { radius: "3px" } },
  });
  await commit("add", "card");
  expect(await read(sheet)).toContain("--radius: 2px;");
  expect(await read(sheet)).toContain("--radius: 3px;");
  await write("theme.css", original);
  await write("components.json", { ...config, tailwind: { css: "theme.css" } });
  const view = await commit("update", "card");
  expect(view.cssVariables?.map((change) => change.action)).toEqual([
    "delete",
    "delete",
    "create",
    "create",
  ]);
  expect(await read(sheet)).toBe(original);
  expect(await read("theme.css")).toContain("--radius: 2px;");
});

it.each(["../globals.css", "/outside.css", "app.ts", ".git/config.css", "missing.css", ""])(
  "fails closed for missing or unsafe target %s",
  async (css) => {
    await write("components.json", { ...config, tailwind: { css } });
    expect(await plan("add", "button")).toMatchObject({ status: "error" });
    expect(await read(sheet)).toBe(original);
    expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  },
);

it("does not adopt a local value when the registry catches up", async () => {
  await commit("add", "button");
  const local = (await read(sheet)).replace("8px", "5rem");
  await write(sheet, local);
  await manifest("button", "5rem");
  const updated = await commit("update", "button");
  expect(updated.cssVariables?.[0].action).toBe("keep_existing");
  await commit("remove", "button");
  expect(await read(sheet)).toContain("--radius: 5rem;");
});

it("allows a new declaration and a deletion at the same offset in an inline block", async () => {
  const text = ":root { --other: 1px } .dark {}";
  await write(sheet, text);
  await commit("add", "button");
  await write("r/button.json", { ...item("button"), cssVars: { light: { gap: "1rem" } } });
  await commit("update", "button");
  expect(await read(sheet)).toBe(":root { --gap: 1rem; --other: 1px } .dark {}");
  await commit("remove", "button");
  expect(await read(sheet)).toBe(text);
});

it("prevents a version downgrade and inconsistent owner evidence from enabling deletion", async () => {
  await commit("add", "button", "card");
  const before = await read(sheet);
  const old = JSON.parse(await read(LOCKFILE_NAME));
  await write(LOCKFILE_NAME, { ...old, lockfileVersion: 3 });
  expect(await plan("remove", "button", "card")).toMatchObject({ status: "error" });
  old.components["@acme/card"].cssVariables[0].managed = false;
  await write(LOCKFILE_NAME, old);
  expect(await plan("remove", "button", "card")).toMatchObject({ status: "error" });
  expect(await read(sheet)).toBe(before);
});

it("keeps the light/dark adapter scoped to shadcn and refuses unsupported operations", async () => {
  const native = { ...item("button") };
  await write("native.json", native);
  expect(
    await openProject(options()).plan({
      kind: "add",
      registry: "native.json",
      components: ["button"],
    }),
  ).toMatchObject({ status: "error", error: { message: expect.stringContaining("cssVars") } });
  for (const extra of [
    { cssVars: { theme: { radius: "12px" } } },
    { css: { ".special": { color: "red" } } },
    { type: "registry:theme" },
  ]) {
    await write("r/button.json", { ...native, ...extra });
    expect(await plan("add", "button")).toMatchObject({ status: "error" });
  }
  expect(await read(sheet)).toBe(original);
});

it("binds external CSS tokens to a revision independently of the consumer stylesheet path", async () => {
  const candidate = { ...item("card"), registryDependencies: ["@outside/button"] };
  await commit("add", "card");
  await write("candidate.json", { items: [candidate] });
  const preview = async (css: string) => {
    await write("components.json", {
      ...config,
      tailwind: { css },
      registries: { ...config.registries, "@outside": "r/{name}.json" },
    });
    const result = await openProject(options()).previewCandidate({
      registry,
      candidate: "candidate.json",
    });
    if (result.status === "error") throw new Error(result.error.message);
    const [external] = result.externalDependencies ?? [];
    if (external?.status !== "resolved") throw new Error(JSON.stringify(result));
    return external.revision;
  };
  const initial = await preview(sheet);
  await write("renamed.css", original);
  expect(await preview("renamed.css")).toBe(initial);
  await write("r/button.json", { ...item("button"), cssVars: { light: { size: "32px" } } });
  expect(await preview(sheet)).not.toBe(initial);
});

it("keeps unrelated CSS owners outside a selective package check", async () => {
  await write("r/button.json", { ...item("button"), dependencies: ["demo@1"] });
  await commit("add", "button", "card");
  await write("package.json", { dependencies: { demo: "2.0.0" } });
  await write("r/card.json", {
    ...item("card"),
    cssVars: { ...item("card").cssVars, light: { radius: "8px", gap: "1rem" } },
  });
  await commit("update", "card");
  expect(await read(sheet)).toContain("--gap: 1rem;");
  expect(await read(sheet)).toContain("--radius: 8px;");
});

const v4 = { ...config, tailwind: { ...config.tailwind, config: "" } };
const themed = (name: string, value = "var(--radius)") => ({
  ...item(name),
  cssVars: {
    ...item(name).cssVars,
    theme: {
      "radius-card": value,
      "color-card": "color-mix(in oklab, red 20%, light-dark(white, black))",
    },
  },
});

it.each([
  "@theme",
  "@theme inline",
  "@theme static",
  "@theme inline static",
  "@theme static  inline",
])("shares, updates and removes %s tokens in the same document", async (block) => {
  const initial = original + block + " {\r\n  /* keep */\r\n  --spacing: 2rem;\r\n}\r\n";
  await write(sheet, initial);
  await write("components.json", v4);
  for (const name of ["button", "card"]) await write("r/" + name + ".json", themed(name));
  const add = await commit("add", "button", "card");
  expect(add.cssVariables).toContainEqual(
    expect.objectContaining({
      selector: "@theme",
      name: "--radius-card",
      action: "create",
      owners: ["@acme/button", "@acme/card"],
    }),
  );
  expect((await read(sheet)).match(/--radius-card:/g)).toHaveLength(1);
  expect(await read(sheet)).toContain(
    "--color-card: color-mix(in oklab, red 20%, light-dark(white, black));",
  );
  for (const name of ["button", "card"]) await write("r/" + name + ".json", themed(name, "12px"));
  expect(await plan("update", "card")).toMatchObject({ status: "error" });
  await commit("update", "button", "card");
  await commit("remove", "button");
  expect(await read(sheet)).toContain("--radius-card: 12px;");
  await commit("remove", "card");
  expect(await read(sheet)).toBe(initial);
});

it.each([
  "",
  "@theme;",
  "@theme {} @theme inline {}",
  "@layer base { @theme {} }",
  "@theme static extra {}",
  "@theme static {} @theme {}",
  "@theme inline inline {}",
  "@theme static static {}",
  "@theme static inline extra {}",
  "@theme { @keyframes pulse; }",
  "@theme { @keyframes { to { opacity: 1 } } }",
  "@theme { @keyframes pulse { @media print {} } }",
  "@theme { @media print {} }",
  "@theme { .child { --color-card: red; } }",
  "@theme { @keyframes pulse {} --gap: 1px; --gap: 2px; }",
  "@theme { --radius-card:1px; --radius-card:1px; }",
])("refuses ambiguous or unsupported theme block %s", async (css) => {
  await write("components.json", v4);
  await write(sheet, original + css);
  await write("r/button.json", themed("button"));
  expect(await plan("add", "button")).toMatchObject({ status: "error" });
  expect(await read(sheet)).toBe(original + css);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("requires v4 and preserves local theme edits when the last owner leaves", async () => {
  await write(sheet, original + "@theme {}");
  await write("r/button.json", themed("button"));
  expect(await plan("add", "button")).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("Tailwind v4") },
  });
  await write("components.json", v4);
  await commit("add", "button");
  await write(sheet, (await read(sheet)).replace("var(--radius)", "2px"));
  await commit("remove", "button");
  expect(await read(sheet)).toContain("--radius-card: 2px;");
});

it("retains theme tokens in a packed candidate and rejects mixed unsafe functions", async () => {
  await write("components.json", v4);
  await write(sheet, original + "@theme inline {}");
  await commit("add", "button");
  const release = themed("button");
  await write("r/button.json", release);
  await write("r/registry.json", {
    name: "acme",
    homepage: "https://example.org",
    items: [release],
  });
  const packed = await run("pack", "r", "--format", "shadcn");
  expect(packed.exitCode, packed.stderr).toBe(0);
  expect(JSON.parse(await read("release.json")).items[0].cssVars).toEqual(release.cssVars);
  const preview = await openProject(options()).previewCandidate({
    candidate: "release.json",
    registry,
    diff: true,
  });
  expect(preview).toMatchObject({
    status: "updates_available",
    cssVariables: expect.arrayContaining([
      expect.objectContaining({ selector: "@theme", name: "--color-card", action: "create" }),
    ]),
  });
  await write("r/button.json", themed("button", "color-mix(in srgb, red, url(private))"));
  expect(await plan("update", "button")).toMatchObject({ status: "error" });
  expect(await read(sheet)).not.toContain("--radius-card");
});

it("manages base-layer light and dark tokens alongside a static theme and restores the original bytes", async () => {
  const local =
    "\uFEFF@layer base {\r\n  /* keep */\r\n  :root {\r\n    --mine: 1px;\r\n  }\r\n  .dark {\r\n  }\r\n  body { margin: 0 }\r\n}\r\n@theme static {}\r\n";
  await write(sheet, local);
  await write("components.json", v4);
  for (const name of ["button", "card"]) await write("r/" + name + ".json", themed(name));
  const preview = ready(await plan("add", "button", "card"));
  expect(await read(sheet)).toBe(local);
  expect(preview.view.cssVariables).toHaveLength(4);
  expect(await apply(preview.ref)).toMatchObject({ status: "applied" });
  const installed = await read(sheet);
  expect(installed).toContain(":root {\r\n    --radius: 8px;\r\n    --mine: 1px;");
  expect(installed).toContain(".dark {\r\n    --accent:");
  expect(installed).toContain("@theme static { --color-card:");
  expect(JSON.parse((await run("doctor", "--json")).stdout).issues).toEqual([]);
  await commit("remove", "card");
  expect(await read(sheet)).toBe(installed);
  await write("r/button.json", {
    ...themed("button"),
    cssVars: { ...themed("button").cssVars, light: { radius: "12px" } },
  });
  await commit("update", "button");
  expect(await read(sheet)).toBe(installed.replace("8px", "12px"));
  await commit("remove", "button");
  expect(await read(sheet)).toBe(local);
});

it("accepts independent selectors across layers but invalidates approvals if their location changes", async () => {
  const local = "@layer base { :root {} }\n.dark {}";
  await write(sheet, local);
  const preview = ready(await plan("add", "button"));
  await write(sheet, ":root {}\n.dark {}");
  expect(await apply(preview.ref)).not.toMatchObject({ status: "applied" });
  expect(await read(sheet)).toBe(":root {}\n.dark {}");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  await write(sheet, local);
  await commit("add", "button");
  await commit("remove", "button");
  expect(await read(sheet)).toBe(local);
});

it.each([
  [
    "@layer base {\n  :root {\n    --radius: private-value !important;\n  }\n}",
    "globals.css:3:5 :root --radius (required by @acme/button). An !important",
  ],
  [":root { --radius: private-value; }", "This declaration belongs to the project"],
  [":root {}\n@layer base { :root {} }", "2 matching blocks (lines 1, 2)"],
  [
    ":root {\n --radius: private-value;\n --radius: private-value; }",
    "Duplicate custom property on lines 2 and 3",
  ],
  ["body {}", "Add one :root block"],
  [':root, [data-theme="private-value"] {}', "globals.css:1. Grouped selectors"],
  ["@media screen { :root {} }", "Use a standalone selector"],
  ['@import "private-value";\n@import "tokens.css";', "does not follow @import (lines 1, 2)"],
])("explains an unsafe or missing target without leaking values from %s", async (css, message) => {
  const local = css + "\n.dark {}";
  await write(sheet, local);
  const preview = await plan("add", "button");
  expect(preview).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining(message) },
  });
  expect(JSON.stringify(preview)).not.toContain("private-value");
  expect(await read(sheet)).toBe(local);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("identifies local drift in a base layer and protects missing or modified tokens even with --overwrite", async () => {
  await write(sheet, "@layer base { :root {} .dark {} }");
  await commit("add", "button");
  await manifest("button", "12px");
  const installed = await read(sheet);
  for (const [value, hint] of [
    ["--radius: private-value;", "edited locally"],
    ["", "declaration is missing"],
  ]) {
    const edited = installed.replace("--radius: 8px;", value);
    await write(sheet, edited);
    const doctor = await run("doctor");
    expect(doctor.exitCode).toBe(1);
    expect(doctor.stdout + doctor.stderr).toContain("Compare the listed CSS declarations");
    const result = await run("update", "--yes", "--overwrite", "--offline");
    expect(result.exitCode).toBe(1);
    expect(result.stdout + result.stderr).toContain(hint);
    expect(result.stdout + result.stderr).not.toContain("private-value");
    expect(await read(sheet)).toBe(edited);
  }
}, 15000);

const motion = (name: string, duration = "250ms") => ({
  ...item(name),
  cssVars: {
    theme: {
      "animate-enter": `enter ${duration} cubic-bezier(0.2, 0, 0, 1)`,
      "ease-tick": "steps(4, jump-end)",
      "ease-ramp": "linear(0, 0.4 50%, 1)",
    },
  },
});

it("isolates shared motion tokens from local keyframes throughout their lifecycle", async () => {
  const frames =
    "@keyframes enter {\r\n    /* local */\r\n    from { --animate-enter: none; opacity: 0 }\r\n    80%, to { opacity: 1 }\r\n  }";
  const initial =
    original +
    "@theme inline static {\r\n  " +
    frames +
    "\r\n  @keyframes exit { to { opacity: 0 } }\r\n}\r\n";
  await write(sheet, initial);
  await write("components.json", v4);
  for (const name of ["button", "card"]) await write("r/" + name + ".json", motion(name));
  const pending = ready(await plan("add", "button", "card"));
  expect(await read(sheet)).toBe(initial);
  expect(pending.view.cssVariables).toHaveLength(3);
  expect(JSON.stringify(pending.view)).not.toContain("opacity");
  expect(await apply(pending.ref)).toMatchObject({ status: "applied" });
  expect(await read(sheet)).toContain(frames);
  expect((await run("doctor", "--json")).exitCode).toBe(0);
  for (const name of ["button", "card"]) await write("r/" + name + ".json", motion(name, "500ms"));
  await commit("update", "button", "card");
  await commit("remove", "button");
  expect(await read(sheet)).toContain("--animate-enter: enter 500ms cubic-bezier(0.2, 0, 0, 1);");
  await commit("remove", "card");
  expect(await read(sheet)).toBe(initial);
});

it("invalidates approval on keyframe edits and leaves local motion overrides untouched", async () => {
  await write("components.json", v4);
  await write(sheet, original + "@theme { @keyframes enter { to { opacity: 1 } } }");
  await write("r/button.json", motion("button"));
  const pending = ready(await plan("add", "button"));
  const changed = (await read(sheet)).replace("opacity: 1", "opacity: .8");
  await write(sheet, changed);
  expect(await apply(pending.ref)).toMatchObject({ status: "stale" });
  expect(await read(sheet)).toBe(changed);
  await commit("add", "button");
  const local = (await read(sheet)).replace("250ms", "1s");
  await write(sheet, local);
  await write("r/button.json", motion("button", "500ms"));
  expect(await openProject(options()).reviewConflicts({ kind: "update" })).toMatchObject({
    total: 1,
    conflicts: [
      { kind: "css-variable", name: "--animate-enter", reason: "modified", selector: "@theme" },
    ],
  });
  expect(await plan("update", "button")).toMatchObject({ status: "error" });
  expect(await read(sheet)).toBe(local);
  await commit("remove", "button");
  expect(await read(sheet)).toContain("enter 1s");
  expect(await read(sheet)).toContain("opacity: .8");
});

it.each([
  "steps(2, url(private))",
  "linear(0, env(private), 1)",
  "cubic-bezier(0, 0, 1, 1); color: red",
])("rejects unsafe motion token %s", async (value) => {
  await write("components.json", v4);
  await write(sheet, original + "@theme {}");
  await write("r/button.json", { ...item("button"), cssVars: { theme: { "ease-test": value } } });
  expect(await plan("add", "button")).toMatchObject({ status: "error" });
  expect(await read(sheet)).toBe(original + "@theme {}");
});

it("leaves imported themes untouched and only edits an explicit local target", async () => {
  const tokens = ':root, [data-theme="private-value"] { --radius: 2px; }';
  const imports = '@import "./tokens.css";\n';
  await write("tokens.css", tokens);
  await write(sheet, imports);
  const failed = await run("add", "@acme/button", "--yes", "--offline");
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).toContain("does not follow @import (line 1)");
  expect(failed.stderr).not.toContain("tokens.css");
  expect(await read(sheet)).toBe(imports);
  expect(await read("tokens.css")).toBe(tokens);
  expect(await readdir(cwd)).not.toContain("src");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  const local = imports + ":root {}\n.dark {}";
  await write(sheet, local);
  await commit("add", "button");
  expect(await read(sheet)).toContain("--radius: 8px");
  await commit("remove", "button");
  expect(await read(sheet)).toBe(local);
  expect(await read("tokens.css")).toBe(tokens);
});
