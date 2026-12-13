import { execa } from "execa";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { createRegpick, openProject } from "@/config.js";
import { summarizeUpdate } from "@/review.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
const request = { registry: "catalog.json", components: ["button"] };
const add = ["add", request.registry, "button"];
let cwd: string;
const client = () => createRegpick({ cwd, offline: true });
const write = (name: string, value: unknown) =>
  writeFile(path.join(cwd, name), typeof value === "string" ? value : JSON.stringify(value));
const catalog = (size: number) => ({
  name: "button",
  files: [
    { path: "button.ts", target: "src/ui/button.ts", content: "export const size = " + size },
  ],
});
const config = {
  compilerOptions: {
    target: "es2022",
    module: "esnext",
    moduleResolution: "bundler",
    strict: true,
    types: [],
    noCheck: true,
    traceResolution: true,
    incremental: true,
    skipLibCheck: true,
  },
  include: ["src"],
};
async function compiler() {
  await mkdir(path.join(cwd, "node_modules"));
  await symlink(
    path.resolve("node_modules/typescript"),
    path.join(cwd, "node_modules/typescript"),
    "junction",
  );
}
async function preview(args: string[], code: number) {
  const { stdout, stderr, exitCode } = await execa(
    process.execPath,
    [bin, ...args, "--offline", "--json", "--typecheck"],
    { cwd, reject: false, timeout: 20000 },
  );
  expect(exitCode, stderr || stdout).toBe(code);
  return readResult(stdout);
}

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick types "));
  await write(request.registry, catalog(40));
  await write("tsconfig.json", config);
  return () => rm(cwd, { force: true, recursive: true });
});

it("checks new files and existing consumers without emitting or disclosing source literals", async () => {
  await compiler();
  const before = await readdir(cwd);
  const added = await preview([...add, "--yes"], 0);
  expect(added.typecheck).toEqual({
    status: "passed",
    checkedFiles: 1,
    diagnosticCount: 0,
    diagnostics: [],
  });
  expect(await client().plan({ ...request, typecheck: true })).toEqual(added);
  expect(await readdir(cwd)).toEqual(before);
  await mkdir(path.join(cwd, "src"));
  const body = Array.from(
    { length: 23 },
    (_, i) => "const value" + i + ": 'private-literal' = size",
  ).join("\n");
  await write("src/app.ts", "import {size} from './ui/button'\n" + body);
  const failed = await preview([...add, "--tsconfig", "tsconfig.json"], 1);
  expect(failed.typecheck).toMatchObject({ status: "failed", diagnosticCount: 23 });
  expect(failed.typecheck.diagnostics).toHaveLength(20);
  expect(failed.typecheck.diagnostics[0]).toEqual({
    code: 2322,
    file: "src/app.ts",
    line: 2,
    column: 7,
  });
  expect(JSON.stringify(failed)).not.toContain("private-literal");
  expect(JSON.stringify(failed.typecheck)).not.toContain(cwd);
  expect(await readdir(path.join(cwd, "src"))).toEqual(["app.ts"]);
}, 30000);

it("preserves successful plan IDs and withholds failed or incomplete plans from review", async () => {
  await compiler();
  await execa(process.execPath, [bin, ...add, "--offline", "--yes"], { cwd });
  const sdk = client();
  const clean = await sdk.planUpdate({ typecheck: true });
  expect(clean).toMatchObject({ typecheck: { status: "no_changes" } });
  expect(summarizeUpdate(clean).outcome).toBe("current");
  await write(request.registry, catalog(44));
  const ordinary = await sdk.planUpdate();
  expect(ordinary).not.toHaveProperty("typecheck");
  expect(ordinary).toHaveProperty("planId");
  const checked = await sdk.planUpdate({ typecheck: "tsconfig.json" });
  expect(checked).toMatchObject(ordinary);
  expect(checked).toMatchObject({ typecheck: { status: "passed" } });
  expect(summarizeUpdate(checked).outcome).toBe("ready");
  expect(
    summarizeUpdate({
      ...checked,
      typecheck: {
        status: "passed",
        checkedFiles: 1,
        diagnosticCount: 1,
        diagnostics: [{ code: 2322 }],
      },
    }).outcome,
  ).toBe("not_checked");
  const partial = await sdk.planUpdate({ typecheck: "../outside.json" });
  expect(partial).toMatchObject({ typecheck: { status: "incomplete" } });
  expect(partial).not.toHaveProperty("planId");
  expect(summarizeUpdate(partial).outcome).toBe("not_checked");
  await write("src/app.ts", "import {size} from './ui/button'\nconst wanted: 40 = size");
  const failed = await preview(["update"], 1);
  expect(await sdk.planUpdate({ typecheck: true })).toEqual(failed);
  expect(failed.typecheck.status).toBe("failed");
  expect(failed).not.toHaveProperty("planId");
  expect(summarizeUpdate(failed).outcome).toBe("failed");
  await write("candidate.json", catalog(48));
  const candidate = await openProject({ cwd, offline: true }).previewCandidate({
    registry: request.registry,
    candidate: "candidate.json",
    typecheck: true,
  });
  expect(candidate).toMatchObject({ typecheck: { status: "failed" } });
}, 30000);

it("reports unsupported plans, compiler and config failures without falling back to an unchecked pass", async () => {
  const sdk = client();
  const check = () => sdk.plan({ ...request, typecheck: true });
  expect(await check()).toMatchObject({
    typecheck: { status: "incomplete", reason: expect.stringMatching(/Install TypeScript/) },
  });
  expect(await sdk.plan({ ...request, typecheck: false })).not.toHaveProperty("typecheck");
  await compiler();
  await write("tsconfig.json", "{");
  expect(await check()).toMatchObject({
    typecheck: { status: "incomplete", reason: expect.stringMatching(/Invalid/) },
  });
  await write("tsconfig.json", { ...config, references: [{ path: "./other" }] });
  expect(await check()).toMatchObject({
    typecheck: { status: "incomplete", reason: expect.stringMatching(/references/) },
  });
  await write(request.registry, { ...catalog(40), dependencies: ["react"] });
  expect(await check()).toMatchObject({
    typecheck: { status: "incomplete", reason: expect.stringMatching(/dependencies/) },
  });
  await write(request.registry, {
    ...catalog(40),
    files: [{ path: "a.js", target: "src/a.js", content: "export {}" }],
  });
  expect(await check()).toMatchObject({
    typecheck: { status: "incomplete", reason: expect.stringMatching(/Only TypeScript/) },
  });
}, 15000);
