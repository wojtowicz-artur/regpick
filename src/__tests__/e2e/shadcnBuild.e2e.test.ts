import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { createRegpick } from "@/client.js";
import { computeHash } from "@/core/hash.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const file = (name: string) => path.join(cwd, name);
const write = (name: string, data: unknown) =>
  writeFile(file(name), typeof data === "string" ? data : JSON.stringify(data));
const read = (name: string) => readFile(file(name), "utf8");
const run = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd, reject: false, timeout: 10000 });
const item = (
  name: string,
  content = "export const size=12\n",
  registryDependencies: string[] = [],
) => ({
  name,
  type: "registry:ui",
  registryDependencies,
  files: [{ type: "registry:ui", path: "ui/" + name + ".tsx", content }],
});
type Item = ReturnType<typeof item>;
async function build(items: Item[], name = "acme") {
  const index = items.map(({ files, ...rest }) => ({
    ...rest,
    files: files.map(({ type, path }) => ({ type, path })),
  }));
  await write("r/registry.json", { name, homepage: "https://example.org", items: index });
  for (const entry of items) await write("r/" + entry.name + ".json", entry);
}
const validate = async (exit: number, ...args: string[]) => {
  const result = await run("validate", "r", "--format", "shadcn", "--json", ...args);
  expect(result.exitCode, result.stderr || result.stdout).toBe(exit);
  return readResult(result.stdout);
};
const pack = (...args: string[]) => run("pack", "r", "--format", "shadcn", ...args);

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick shadcn build "));
  await mkdir(file("r"));
  return () => rm(cwd, { force: true, recursive: true });
});

it("separates schema validation from checking each install and preserves a previous candidate on failure", async () => {
  await write("regpick.config.mjs", 'throw new Error("never load project config")');
  await write("components.json", "malformed");
  await write("release.json", "previous candidate");
  await mkdir(file("src/components/ui"), { recursive: true });
  await write("src/components/ui/button.tsx", "author-only button");
  await build(
    [
      item("button"),
      item("dialog", 'import { Button } from "@/registry/style/ui/button"'),
      item("command", 'export * from "./dialog"', ["dialog"]),
    ],
    "shadcn/ui",
  );
  const original = await readdir(cwd);
  expect((await run("validate", "r/registry.json", "--format", "shadcn")).exitCode).toBe(0);
  const output = await validate(1);
  expect(output).toMatchObject({
    command: "validate",
    status: "issues_found",
    format: "shadcn",
    componentCount: 3,
    fileCount: 3,
    build: { registry: "@shadcn", checked: 3, blocked: ["@shadcn/command", "@shadcn/dialog"] },
    issues: [
      {
        code: "missing_import",
        component: "@shadcn/dialog",
        dependency: "@shadcn/button",
        affected: ["@shadcn/command", "@shadcn/dialog"],
      },
    ],
  });
  expect(output.build).not.toHaveProperty("candidateId");
  expect(await createRegpick({ cwd }).validate("r", { format: "shadcn" })).toEqual(output);
  const text = await run("validate", "r", "--format", "shadcn");
  expect(text.stdout).toContain("registryDependencies of @shadcn/dialog");
  expect(text.stdout).toContain("Also affects @shadcn/command");
  expect(text.stdout).not.toContain("Schema only");
  expect((await pack("--force")).exitCode).toBe(1);
  expect(await read("release.json")).toBe("previous candidate");
  expect(await readdir(cwd)).toEqual(original);
}, 15000);

it("packs the reviewed bytes deterministically and uses them in a consumer with a different layout", async () => {
  const dialog = item("dialog", 'import "@/registry/style/ui/button"', ["@acme/button"]);
  await build([dialog, item("button")]);
  await write("components.json", {
    registries: { "@acme": "r/{name}.json" },
    aliases: { components: "~/blocks", ui: "~/design", utils: "~/lib/cn" },
  });
  await write("tsconfig.json", { compilerOptions: { paths: { "~/*": ["./src/*"] } } });
  await write("package.json", { name: "fixture", private: true });
  const install = await run("add", "@acme/dialog", "--yes", "--portable", "--offline");
  expect(install.exitCode, install.stderr).toBe(0);
  const lock = await read(LOCKFILE_NAME);
  const next = item("button", "export const size=16\n");
  await build([next, dialog], "Display name");
  const output = await validate(0, "--registry", "@acme");
  expect(output).toEqual(
    await createRegpick({ cwd }).validate("r", { format: "shadcn", registry: "@acme" }),
  );
  const result = await pack("--registry", "@acme");
  expect(result.exitCode, result.stderr).toBe(0);
  const candidate = await read("release.json");
  expect(computeHash(candidate)).toBe(output.build.candidateId);
  expect(result.stdout).toContain(output.build.candidateId);
  expect(candidate).not.toContain(cwd);
  await build([dialog, next]);
  await write("r/button.json", {
    meta: { private: "not part of the review" },
    ...Object.fromEntries(Object.entries(next).reverse()),
  });
  expect((await pack("out/reversed.json")).exitCode).toBe(0);
  expect(await read("out/reversed.json")).toBe(candidate);
  expect((await pack()).exitCode).toBe(1);
  expect((await pack("--force")).exitCode).toBe(0);
  expect((await pack("partial.json", "--select", "button")).exitCode).toBe(0);
  await rm(file("r"), { recursive: true, force: true });
  const partial = [
    "--registry",
    "@acme",
    "--candidate",
    "partial.json",
    "--check",
    "--offline",
    "--json",
  ];
  const limited = await run("update", "@acme/button", ...partial);
  expect(readResult(limited.stdout)).toMatchObject({
    status: "updates_available",
    candidateId: computeHash(await read("partial.json")),
    scope: { components: 1, registries: 1 },
  });
  const incomplete = await run("update", ...partial);
  expect(readResult(incomplete.stdout)).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("@acme/dialog") },
  });
  const review = await run(
    "update",
    "--candidate",
    "release.json",
    "--registry",
    "@acme",
    "--merge",
    "--check",
    "--offline",
    "--json",
  );
  expect(review.exitCode).toBe(1);
  expect(readResult(review.stdout)).toMatchObject({
    status: "updates_available",
    candidateId: output.build.candidateId,
    scope: { components: 2, registries: 1 },
    components: [{ name: "@acme/button" }],
  });
  const wrongRegistry = { ...JSON.parse(candidate), regpickRegistry: "@other" };
  await write("other.json", wrongRegistry);
  const wrong = await run(
    "update",
    "--candidate",
    "other.json",
    "--registry",
    "@acme",
    "--check",
    "--offline",
    "--json",
  );
  expect(wrong.exitCode).toBe(1);
  expect(readResult(wrong.stdout)).toMatchObject({
    status: "error",
    error: { message: expect.stringContaining("different registry") },
  });
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await read("src/design/button.tsx")).toContain("12");
  expect(await read("src/design/dialog.tsx")).toContain("~/design/button");
}, 20000);

it("does not fetch dependencies, includes or remote schemas while checking a build", async () => {
  await build([item("a", 'import "@/components/ui/button"', ["button", "@icons/star"])]);
  const result = await validate(0, "--offline");
  expect(result.build.externalDependencies).toEqual(["@icons/star", "@shadcn/button"]);
  expect(result.build.externalImports).toEqual([
    { component: "@acme/a", file: "src/components/ui/a.tsx", specifier: "@/components/ui/button" },
  ]);
  const packed = await pack();
  expect(packed.exitCode).toBe(0);
  expect(packed.stdout).toContain("External dependencies");
  expect(JSON.parse(await read("release.json")).items[0].registryDependencies).toEqual([
    "button",
    "@icons/star",
  ]);
  await write("r/registry.json", { items: [item("a")], include: ["another.json"] });
  expect(await validate(1)).toMatchObject({ status: "error", error: { code: "ValidationError" } });
  await build([item("a", "", ["https://example.org/private.json?TOKEN=PRIVATE"])]);
  const broken = await validate(1);
  expect(broken.issues[0].code).toBe("unsupported_item");
  expect(JSON.stringify(broken)).not.toContain("PRIVATE");
}, 12000);

it("rejects incomplete or unsafe indexes before reading any referenced files", async () => {
  const a = item("card");
  const client = createRegpick({ cwd });
  for (const index of [
    { items: [] },
    { items: [a, a] },
    { items: [a, item("CARD")] },
    { items: [item("registry")] },
    { items: [item("../path")] },
    { items: [a], pagination: { offset: 0, total: 2, hasMore: true } },
    { items: [{ ...a, type: "unknown" }] },
    { items: [a], include: ["not-read.json"] },
  ]) {
    await write("r/registry.json", { name: "acme", ...index });
    expect(await client.validate("r", { format: "shadcn" })).toMatchObject({
      status: "error",
      error: { code: "ValidationError" },
    });
  }
  await build([a], "Needs a namespace");
  expect(await validate(1)).toMatchObject({
    error: { message: expect.stringContaining("--registry") },
  });
  expect((await validate(0, "--registry", "@custom")).build.registry).toBe("@custom");
  await expect(
    client.validate("r", { format: "shadcn", registry: "@acme/no" }),
  ).resolves.toMatchObject({ status: "error" });
  expect(
    await client.validate("r/registry.json", { format: "shadcn", registry: "@acme" }),
  ).toMatchObject({ status: "error" });
  expect(await client.validate("r", { registry: "@acme" })).toMatchObject({ status: "error" });
});

it("collects missing, invalid and stale item files with no private source fragments", async () => {
  const names = ["absent", "bad", "different", "file", "graph", "inline", "props", "url", "valid"];
  await build(names.map((n) => item(n)));
  await rm(file("r/absent.json"));
  await write("r/bad.json", '{"broken":"PRIVATE');
  await write("r/different.json", item("another"));
  await write("r/file.json", {
    ...item("file"),
    files: [{ path: "stale.tsx", type: "registry:ui", content: "PRIVATE" }],
  });
  await write("r/graph.json", item("graph", "", ["@acme/valid"]));
  await write("r/inline.json", {
    ...item("inline"),
    files: [{ path: "ui/inline.tsx", type: "registry:ui" }],
  });
  await write("r/props.json", { ...item("props"), envVars: { PRIVATE: { value: "PRIVATE" } } });
  await write("r/url.json", {
    ...item("url"),
    files: [{ ...item("url").files[0], url: "https://example.org/PRIVATE" }],
  });
  const result = await validate(1);
  expect(result.build.blocked).toEqual(names.slice(0, -1).map((n) => "@acme/" + n));
  expect(result.issues).toHaveLength(8);
  expect(JSON.stringify(result)).not.toContain("PRIVATE");
  expect((await pack("out/release.json")).exitCode).toBe(1);
  expect(await readdir(cwd)).toEqual(["r"]);
});

it("does not overwrite build inputs, state or non-JSON files, even with --force", async () => {
  await build([item("button")]);
  const index = await read("r/registry.json");
  const button = await read("r/button.json");
  for (const name of [
    "r/registry.json",
    "r/button.json",
    LOCKFILE_NAME,
    ".regpick/bases/test.json",
    ".git/test.json",
    "package.json",
    "components.json",
    "other/.regpick/bases/test.json",
    "release.txt",
  ]) {
    expect((await pack(name, "--force")).exitCode, name).toBe(1);
  }
  expect(await read("r/registry.json")).toBe(index);
  expect(await read("r/button.json")).toBe(button);
  expect(await readdir(cwd)).toEqual(["r"]);
}, 15000);

it.skipIf(process.platform === "win32")(
  "refuses a linked document, output aliases to inputs and linked output files",
  async () => {
    await build([item("button")]);
    await write("outside.json", item("button"));
    await rm(file("r/button.json"));
    await symlink(file("outside.json"), file("r/button.json"));
    expect((await validate(1)).issues).toMatchObject([{ code: "invalid_build" }]);
    await rm(file("r/button.json"));
    await build([item("button")]);
    await symlink(file("r"), file("linked"), "dir");
    await symlink(file("outside.json"), file("out.json"));
    expect((await pack("linked/registry.json", "--force")).exitCode).toBe(1);
    expect((await pack("out.json", "--force")).exitCode).toBe(1);
    expect(JSON.parse(await read("outside.json"))).toEqual(item("button"));
    expect((await readdir(file("r"))).sort()).toEqual(["button.json", "registry.json"]);
  },
);

it("validates and packs exactly the selected closure, and still finds providers outside it", async () => {
  const dialog = item("dialog", 'import "@/registry/style/ui/button"');
  const originals = [
    item("button"),
    item("command", 'export * from "./dialog"', ["@acme/dialog"]),
    item("unrelated", "", ["@shared/other"]),
  ];
  await build([dialog, ...originals]);
  const invalid = await validate(1, "--select", "command");
  expect(invalid.build).toMatchObject({
    total: 4,
    checked: 2,
    blocked: ["@acme/command", "@acme/dialog"],
  });
  expect(invalid.issues[0].dependency).toBe("@acme/button");
  await build([{ ...dialog, registryDependencies: ["@acme/button"] }, ...originals]);
  await write("r/unrelated.json", "invalid");
  const valid = await validate(0, "--select", "command,@acme/command");
  expect(valid.build).toMatchObject({
    total: 4,
    checked: 3,
    blocked: [],
    externalDependencies: [],
  });
  expect(valid).toEqual(
    await createRegpick({ cwd }).validate("r", { format: "shadcn", components: ["command"] }),
  );
  expect((await pack("--components", "command")).exitCode).toBe(1);
  expect((await pack("--select", "command")).exitCode).toBe(0);
  const bytes = await read("release.json");
  expect(computeHash(bytes)).toBe(valid.build.candidateId);
  const data = JSON.parse(bytes);
  expect(data.regpickRegistry).toEqual("@acme");
  expect(data.items.map((it: Item) => it.name)).toEqual(["button", "command", "dialog"]);
  expect((await validate(1)).build.blocked).toEqual(["@acme/unrelated"]);
  expect((await validate(1, "--select", "not-found")).error.message).toMatch(/Unknown item/);
  expect((await pack("--select", "@other/button", "--force")).exitCode).toBe(1);
  expect(await read("release.json")).toBe(bytes);
}, 15000);

it("accepts the style prefix in older indexes but refuses a different module with the same basename", async () => {
  await build([item("button")], "shadcn/ui");
  const index = JSON.parse(await read("r/registry.json"));
  index.items[0].files[0].path = "registry/new-york/ui/button.tsx";
  await write("r/registry.json", index);
  expect((await validate(0)).status).toBe("ok");
  index.items[0].files[0].path = "registry/new-york/hooks/button.tsx";
  await write("r/registry.json", index);
  expect((await validate(1)).issues).toMatchObject([{ code: "invalid_build" }]);
});

it("supports fileless package and collection items while refusing empty stubs and unsupported mutations", async () => {
  const items = [
    { name: "deps", type: "registry:item", dependencies: ["clsx"] },
    { name: "bundle", type: "registry:block", registryDependencies: ["@acme/deps"] },
    { name: "theme", type: "registry:theme", cssVars: { light: { primary: "red" } } },
    { name: "empty", type: "registry:ui" },
    { name: "reference", type: "registry:item", dependencies: ["clsx"], href: "PRIVATE.json" },
  ];
  await write("r/registry.json", { name: "acme", items });
  for (const entry of items) await write("r/" + entry.name + ".json", entry);
  const check = await validate(1);
  expect(check.build.blocked).toEqual(["@acme/empty", "@acme/reference", "@acme/theme"]);
  expect(check.issues).toMatchObject([
    { code: "invalid_build" },
    { code: "invalid_build" },
    { code: "unsupported_item" },
  ]);
  expect(JSON.stringify(check)).not.toContain("PRIVATE");
  const result = await validate(0, "--select", "bundle");
  expect(result).toMatchObject({
    componentCount: 2,
    fileCount: 0,
    build: { total: 5, checked: 2 },
  });
  expect((await pack("--select", "bundle")).exitCode).toBe(0);
  expect(JSON.parse(await read("release.json")).items).toMatchObject([
    { name: "bundle", files: [], registryDependencies: ["@acme/deps"] },
    { name: "deps", files: [], dependencies: ["clsx"] },
  ]);
});

it.each(["native", "shadcn"])(
  "preserves edits and newly created %s outputs while packing with --force",
  async (format) => {
    await build([item("button")]);
    await write("r/button.tsx", "export const Button = 1;");
    await write(
      "edit.mjs",
      `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    const read = fs.readFile;
    fs.readFile = async (target, ...args) => {
      const bytes = await read(target, ...args);
      if (typeof target === "string" && ["button.tsx","button.json"].includes(path.basename(target)))
        await fs.writeFile("release.json", "editor");
      return bytes;
    };
    syncBuiltinESMExports();
  `,
    );
    for (const exists of [false, true]) {
      if (exists) await write("release.json", "original");
      const result = await execa(
        process.execPath,
        [
          "--import",
          "./edit.mjs",
          bin,
          "pack",
          "r",
          "release.json",
          "--force",
          ...(format === "shadcn" ? ["--format", "shadcn"] : []),
        ],
        { cwd, reject: false },
      );
      expect(await read("release.json")).toBe("editor");
      expect(result.exitCode, result.stderr).toBe(1);
      expect((await readdir(cwd)).sort()).toEqual(["edit.mjs", "r", "release.json"]);
    }
  },
);

it.skipIf(process.platform === "win32")(
  "rejects a redirected output directory even when both manifests have the same bytes",
  async () => {
    await build([item("button")]);
    for (const dir of ["first", "second"]) {
      await mkdir(file(dir));
      await write(dir + "/release.json", "original");
    }
    await symlink("first", file("current"), "dir");
    await write(
      "redirect.mjs",
      `
      import fs from "node:fs/promises";
      import path from "node:path";
      import { syncBuiltinESMExports } from "node:module";
      const read = fs.readFile;
      fs.readFile = async (target, ...args) => {
        if (typeof target === "string" && path.basename(target) === "button.json") {
          await fs.unlink("current");
          await fs.symlink("second", "current", "dir");
        }
        return read(target, ...args);
      };
      syncBuiltinESMExports();
    `,
    );
    const result = await execa(
      process.execPath,
      [
        "--import",
        "./redirect.mjs",
        bin,
        "pack",
        "r",
        "current/release.json",
        "--format",
        "shadcn",
        "--force",
      ],
      { cwd, reject: false },
    );
    expect(result.exitCode, result.stderr).toBe(1);
    expect(result.stderr).toContain("Manifest path changed");
    for (const dir of ["first", "second"])
      expect(await read(dir + "/release.json")).toBe("original");
  },
);
