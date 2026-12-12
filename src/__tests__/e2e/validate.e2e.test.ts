import { execa } from "execa";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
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
  expect(stdout.split("\n")).toHaveLength(1);
  const output = JSON.parse(stdout);
  expect(output.schemaVersion).toBe(1);
  return output;
}

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-validate-"));
  return () => rm(cwd, { force: true, recursive: true });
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
    "regpick.mjs",
    `export default {
    registry:{sources:{ui:"./catalog"}},
    install:{packageManager:"not-installed"},
    plugins:[{type:"transform",name:"never",transform(){throw new Error("Do not transform")}}]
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
    source: path.join("catalog", "registry.json"),
    componentCount: 2,
    fileCount: 2,
    issues: [],
  });
  const result = await run("./catalog");
  expect(result.stdout).toMatch(/Registry checks passed/);
  expect(await readdir(cwd, { recursive: true })).toEqual(before);
  expect(await readFile(path.join(cwd, JOURNAL_NAME), "utf8")).toBe("untouched journal");
  expect(await readFile(path.join(cwd, LOCKFILE_NAME), "utf8")).toBe("untouched state");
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
  const output = human.stdout + human.stderr;
  expect(output).toMatch(/Missing registry dependency: missing/);
  expect(output).toMatch(/Cannot read a.ts for a/);
  expect(output).toMatch(/No compatible version found for react/);
  expect(output).not.toContain("secret");
  expect(await readdir(cwd)).toEqual(["registry.json"]);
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
