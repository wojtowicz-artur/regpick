import { execa } from "execa";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const json = (file: string, value: unknown) => write(file, JSON.stringify(value));
const run = (source: string, ...args: string[]) =>
  execa(process.execPath, [bin, "validate", source, ...args], {
    cwd,
    reject: false,
    timeout: 8000,
  });
async function validate(code: number, source = "registry.json") {
  const { stdout, stderr, exitCode } = await run(source, "--json");
  expect(exitCode, stderr || stdout).toBe(code);
  return readResult(stdout);
}

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-validate-"));
  return () => rm(cwd, { force: true, recursive: true });
});

it("separates the published shadcn JSON Schema from installing a whole registry", async () => {
  const item = (name: string, version: string) => ({
    name,
    type: "registry:ui",
    dependencies: ["react@" + version],
    files: [{ path: name + ".tsx", type: "registry:ui", content: "export const ok=true" }],
  });
  await json("registry.json", {
    name: "test",
    homepage: "https://example.org",
    items: [item("legacy", "18"), item("new", "19")],
  });
  const schema = await run("registry.json", "--format", "shadcn", "--json");
  expect(schema.exitCode).toBe(0);
  expect(readResult(schema.stdout)).toMatchObject({
    command: "validate",
    status: "ok",
    format: "shadcn",
    schema: "registry",
    componentCount: 2,
    fileCount: 2,
    issues: [],
  });
  expect(await validate(1)).toMatchObject({
    status: "issues_found",
    issues: [{ code: "dependency_conflict" }],
  });
  await json("item.json", { ...item("button", "19"), cssVars: { light: { primary: "red" } } });
  const result = await run("item.json", "--format=shadcn");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain("registry-item JSON Schema only");
  expect(result.stdout).not.toContain("Registry checks passed");
});

it("checks one local document without loading configuration, includes or schema URLs", async () => {
  await write("regpick.config.mjs", 'throw new Error("never execute")');
  await json("registry.json", {
    $schema: "https://example.org/private.json",
    include: ["absent.json"],
    items: [
      {
        name: "card",
        type: "registry:component",
        files: [{ path: "missing.tsx", type: "registry:component" }],
      },
    ],
  });
  const original = await readdir(cwd);
  expect((await run("registry.json", "--format", "shadcn", "--offline")).exitCode).toBe(0);
  for (const [source, ...args] of [
    ["https://example.org/key.json", "--format", "shadcn"],
    ["@acme", "--format", "shadcn"],
    ["registry.json", "--format", "invalid"],
    ["registry.json", "--format", "shadcn", "--cache"],
  ]) {
    const result = await run(source, ...args, "--json");
    expect(result.exitCode).toBe(1);
    expect(readResult(result.stdout)).toMatchObject({
      status: "error",
      error: { code: "ValidationError" },
    });
  }
  expect(await readdir(cwd)).toEqual(original);
}, 15000);

it("reports schema paths without exposing document data or environment keys", async () => {
  await json("registry.json", {
    items: [
      {
        name: "config",
        type: "registry:file",
        files: [{ type: "registry:file", path: "example", content: "PRIVATE_TEXT" }],
        envVars: { PRIVATE_KEY: { token: "PRIVATE_TOKEN" } },
      },
    ],
  });
  const result = await run("registry.json", "--format", "shadcn", "--json");
  expect(result.exitCode).toBe(1);
  expect(result.stdout + result.stderr).not.toContain("PRIVATE");
  expect(readResult(result.stdout)).toMatchObject({
    status: "issues_found",
    format: "shadcn",
    issues: expect.arrayContaining([
      expect.objectContaining({
        code: "schema_violation",
        path: "/items/0/files/0",
        message: expect.stringContaining("target"),
      }),
      expect.objectContaining({ code: "schema_violation", path: "/items/0/envVars" }),
    ]),
  });
  await write("registry.json", '{"name":PRIVATE_TOKEN}');
  const broken = await run("registry.json", "--format", "shadcn", "--json");
  expect(broken.exitCode).toBe(1);
  expect(broken.stdout + broken.stderr).not.toContain("PRIVATE");
});

it("checks aliases, references and packages without using project state, transforms or installs", async () => {
  await mkdir(path.join(cwd, "catalog"));
  await json("catalog/registry.json", {
    items: [
      { name: "button", href: "./nested.json" },
      { title: "icon", files: [{ path: "icon.ts", content: "" }], dependencies: ["react@>=18"] },
    ],
  });
  await json("catalog/nested.json", {
    name: "alias",
    files: [{ path: "button.ts" }],
    registryDependencies: ["icon"],
    dependencies: ["react@^18", "theme@workspace:*"],
  });
  await write("catalog/button.ts", "private component source");
  await write(
    "regpick.config.mjs",
    `export default {
    registry:{sources:{ui:"./catalog"}},
    install:{packageManager:"not-installed"},
    plugins:[{type: "file-transform", apiVersion: 1, version: "1",name:"never",transform(){throw new Error("Do not transform")}}]
  }`,
  );
  await json("package.json", { dependencies: { react: "17" } });
  await write(JOURNAL_NAME, "untouched journal");
  await write(LOCKFILE_NAME, "untouched state");
  const before = await readdir(cwd, { recursive: true });
  expect(await validate(0, "ui")).toEqual({
    schemaVersion: 1,
    command: "validate",
    status: "ok",
    source: "catalog/registry.json",
    componentCount: 2,
    fileCount: 2,
    issues: [],
  });
  const result = await run("./catalog");
  expect(result.stdout).toContain("(2 components, 2 files)");
  expect(result.stdout).toMatch(/Registry checks passed/);
  expect(await readdir(cwd, { recursive: true })).toEqual(before);
  expect(await readFile(path.join(cwd, JOURNAL_NAME), "utf8")).toBe("untouched journal");
  expect(await readFile(path.join(cwd, LOCKFILE_NAME), "utf8")).toBe("untouched state");
});

it("detects colliding basenames in mixed Windows and POSIX registry paths", async () => {
  await json("registry.json", [
    { name: "one", files: [{ path: "one\\button.ts", content: "a" }] },
    { name: "two", files: [{ path: "two/button.ts", content: "b" }] },
  ]);
  expect(await validate(1)).toMatchObject({
    issues: [{ code: "invalid_target", message: expect.stringContaining("same path") }],
  });
});

it("keeps terminal controls out of messages while preserving structured values", async () => {
  const name = "\u001b[34mbutton\u001b[0m\u0007";
  await json("registry.json", [{ name, files: [{ path: "button.ts", content: "ok" }] }]);
  const normal = await run("registry.json");
  expect(normal.stdout).toContain("(1 component, 1 file)");
  const list = await execa(process.execPath, [bin, "list", "registry.json"], { cwd });
  expect(list.stdout).toContain("Registry loaded (1 item)");
  expect(list.stdout).toContain("- button [registry:file]");
  expect(list.stdout).not.toContain(name);
  const { stdout } = await execa(process.execPath, [bin, "list", "registry.json", "--json"], {
    cwd,
  });
  expect(readResult(stdout)).toMatchObject({ components: [{ name }] });

  await json("registry.json", [{ name }, { name }]);
  const duplicate = await run("registry.json");
  expect(duplicate.stderr).toContain("Duplicate registry item: button");
  expect(duplicate.stderr).not.toContain("\u0007");
  expect(await validate(1)).toMatchObject({
    error: { message: "Duplicate registry item: " + name },
  });
});

it("reports independent graph, destination, file and package findings in one run", async () => {
  await json("registry.json", [
    {
      name: "a",
      registryDependencies: ["b", "missing"],
      dependencies: ["react@18"],
      files: [{ path: "a.ts", target: "src/x.ts" }],
    },
    {
      name: "b",
      registryDependencies: ["a"],
      devDependencies: ["react@19"],
      files: [{ path: "b.ts", target: "src/./x.ts" }],
    },
    { dependencies: ["--invalid"], files: [{ content: "secret" }] },
  ]);
  const result = await validate(1);
  expect(result).toMatchObject({
    command: "validate",
    status: "issues_found",
    componentCount: 3,
    fileCount: 3,
    issues: [
      { code: "missing_registry_dependency", component: "a", dependency: "missing" },
      { code: "invalid_name", index: 2 },
      { code: "invalid_package", component: "unnamed-item", spec: "--invalid" },
      { code: "dependency_cycle", message: expect.stringMatching(/a -> b -> a/) },
      { code: "invalid_target", message: expect.stringMatching(/same path.*x\.ts/) },
      {
        code: "dependency_conflict",
        package: "react",
        requirements: [{ component: "a" }, { component: "b" }],
      },
      { code: "unreadable_file", component: "a", file: "a.ts" },
      { code: "unreadable_file", component: "b", file: "b.ts" },
    ],
  });
  expect(JSON.stringify(result)).not.toContain("secret");
  const human = await run("registry.json");
  expect(human.exitCode).toBe(1);
  expect(human.stderr).toContain("Found 8 registry issues.");
  const output = human.stdout + human.stderr;
  expect(output).toMatch(/Missing registry dependency: missing/);
  expect(output).toMatch(/Cannot read a.ts for a/);
  expect(output).toMatch(/No compatible version found for react/);
  expect(output).not.toContain("secret");
  expect(await readdir(cwd)).toEqual(["registry.json"]);
});

it("keeps blank dependency references visible and rejects them before add or update", async () => {
  const component = { name: "button", files: [{ target: "button.ts", content: "original" }] };
  const install = (...args: string[]) =>
    execa(process.execPath, [bin, ...args, "--yes"], { cwd, reject: false });
  const invalid = { ...component, registryDependencies: ["", "", "  "] };
  await json("registry.json", invalid);
  expect((await run("registry.json")).stdout).toContain('Missing registry dependency: ""');
  expect(await validate(1)).toMatchObject({
    issues: [
      { code: "missing_registry_dependency", dependency: "" },
      { code: "missing_registry_dependency", dependency: "  " },
    ],
  });
  const add = await install("add", "registry.json", "button");
  expect(add.exitCode).toBe(1);
  expect(add.stderr).toContain('Missing registry dependencies in registry.json: "", "  "');
  expect(await readdir(cwd)).toEqual(["registry.json"]);

  await json("registry.json", component);
  expect((await install("add", "registry.json", "button")).exitCode).toBe(0);
  const lock = await readFile(path.join(cwd, LOCKFILE_NAME), "utf8");
  await json("registry.json", { ...invalid, version: "2.0.0" });
  const update = await install("update", "button");
  expect(update.exitCode).toBe(1);
  expect(update.stderr).toContain('Missing registry dependencies in registry.json: "", "  "');
  expect(await readFile(path.join(cwd, LOCKFILE_NAME), "utf8")).toBe(lock);
  expect(await readFile(path.join(cwd, "button.ts"), "utf8")).toBe("original");
});

it("requires a real identity only for the selected installation graph", async () => {
  await json("registry.json", [
    { title: "icon", files: [{ target: "icon.ts", content: "icon" }] },
    { files: [{ target: "other.ts", content: "other" }] },
    { name: "  ", files: [] },
    { name: "bad", registryDependencies: ["unnamed-item"] },
  ]);
  expect(await validate(1)).toMatchObject({
    issues: [
      { code: "invalid_name", index: 1 },
      { code: "invalid_name", index: 2 },
    ],
  });
  const install = (name: string) =>
    execa(process.execPath, [bin, "add", "registry.json", name, "--yes"], { cwd, reject: false });
  for (const name of ["bad", "--all"]) {
    const result = await install(name);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Missing component name or title at items[1]");
  }
  expect(await readdir(cwd)).toEqual(["registry.json"]);
  expect((await install("icon")).exitCode).toBe(0);
  expect(await readFile(path.join(cwd, "icon.ts"), "utf8")).toBe("icon");
});

it.each([
  { value: { items: "wrong" }, error: /Unsupported manifest/ },
  { value: [{ name: "a" }, { name: "a" }], error: /Duplicate registry item: a/ },
  { value: [{ name: "a", files: [{ content: false }] }], error: /Manifest validation failed/ },
  { value: [{ href: "./missing.json" }], error: /missing.json/ },
])("rejects malformed or unavailable entries $value", async ({ value, error }) => {
  await json("registry.json", value);
  expect(await validate(1)).toMatchObject({
    status: "error",
    error: { code: "RegistryError", message: expect.stringMatching(error) },
  });
});

it.each([
  { targets: ["../elsewhere.ts"], error: /outside project/ },
  { targets: ["regpick.lock.json"], error: /state files/ },
  { targets: ["ui", "ui/index.ts"], error: /also required as a directory/ },
])("enforces the installation policy for $targets", async ({ targets, error }) => {
  await json("registry.json", {
    name: "button",
    files: targets.map((target) => ({ target, content: "" })),
  });
  expect(await validate(1)).toMatchObject({
    issues: [{ code: "invalid_target", message: expect.stringMatching(error) }],
  });
});

it("reads remote files relative to the referenced manifest and diagnoses HTTP errors", async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url!);
    switch (request.url) {
      case "/registry.json":
        return response.end(JSON.stringify([{ href: "./items/card.json" }]));
      case "/items/card.json":
        return response.end(
          JSON.stringify({
            name: "card",
            files: [{ path: "card.ts" }, { url: "./missing.ts", path: "other.ts" }],
          }),
        );
      case "/items/card.ts":
        return response.end("private source");
      default:
        response.statusCode = 404;
        response.end("not found");
    }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No TCP address");
    const output = await validate(1, `http://127.0.0.1:${address.port}/registry.json`);
    expect(output).toMatchObject({
      command: "validate",
      status: "issues_found",
      fileCount: 2,
      issues: [{ code: "unreadable_file", component: "card", file: "./missing.ts" }],
    });
    expect(requests.sort()).toEqual([
      "/items/card.json",
      "/items/card.ts",
      "/items/missing.ts",
      "/registry.json",
    ]);
    expect(JSON.stringify(output)).not.toContain("private source");
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

it("validates relative imports against each component's reachable output files", async () => {
  const item = (name: string, content: string, registryDependencies: string[] = []) => ({
    name,
    registryDependencies,
    files: [{ target: "src/" + name + ".ts", content }],
  });
  const button = item("button", "export const Button=1");
  const middle = item("middle", "", ["button"]);
  const dialog = item("dialog", 'export {Button} from "./button.js"');
  const command = item("command", "", ["dialog"]);
  const complete = item("complete", "", ["dialog", "button"]);
  await mkdir(path.join(cwd, "src"));
  await write("src/button.ts", "export const Button=2");
  await json("registry.json", [button, middle, dialog, command, complete]);
  expect(await validate(1)).toMatchObject({
    issues: [
      {
        code: "missing_import",
        specifier: "./button.js",
        file: "src/dialog.ts",
        dependency: "button",
        component: "dialog",
        affected: ["command", "dialog"],
      },
    ],
  });
  dialog.registryDependencies.push("middle");
  await json("registry.json", [button, middle, dialog, command, complete]);
  expect(await validate(0)).toMatchObject({ issues: [] });
});
