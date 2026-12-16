import { execa } from "execa";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const release = JSON.stringify({
  name: "private-card",
  files: [{ path: "card.ts", target: "card.ts", content: "export const a = 1\n" }],
});
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const roster = (rows: unknown) => write("ci/projects.json", JSON.stringify(rows));
const review = (...args: string[]) =>
  execa(
    process.execPath,
    [
      bin,
      "review",
      "ci/projects.json",
      "--cwd",
      cwd,
      "--candidate",
      "release.json",
      "--offline",
      ...args,
    ],
    { reject: false },
  );
const app = { project: "Shop", owner: "Web", cwd: "../shop", registry: "catalog.json" };
const missing = { project: "Other", owner: "UI", artifact: "absent.json" };

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-review-"));
  await mkdir(path.join(cwd, "ci"));
  await write("release.json", release);
  return () => rm(cwd, { recursive: true, force: true });
});

it("checks local projects and keeps missing CI jobs without leaking source details", async () => {
  const dir = path.join(cwd, "shop");
  await mkdir(dir);
  await write("shop/catalog.json", release);
  await execa(
    process.execPath,
    [bin, "add", "catalog.json", "private-card", "--offline", "--yes"],
    { cwd: dir },
  );
  const lock = () => readFile(path.join(dir, LOCKFILE_NAME), "utf8");
  const before = await lock();
  await write("shop/regpick.config.mjs", 'console.log("private log"); export default {}');
  await roster([missing, { ...app, profile: "stable" }]);
  const result = await review("--format", "json", "--check");
  expect(result.exitCode, result.stderr).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: false,
    candidate: computeHash(release),
    total: 2,
    rows: [
      { project: "Other", decision: "incomplete" },
      { project: "Shop", profile: "stable", status: "current" },
    ],
  });
  expect(result.stdout).not.toMatch(/private|catalog|card.ts/);
  expect(await lock()).toBe(before);
  expect(await readFile(path.join(dir, "card.ts"), "utf8")).toBe("export const a = 1\n");
});

it("counts malformed and missing summaries even with truncated Markdown", async () => {
  await write("ci/bad.json", "{");
  await roster([missing, { project: "Docs", owner: "UI", artifact: "bad.json" }]);
  const result = await review("--max-rows", "1");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toMatch(/^## Regpick candidate readiness/);
  expect(result.stdout).toContain("2 incomplete");
  const checked = await review("--max-rows", "1", "--check");
  expect(checked.exitCode).toBe(2);
  expect(checked.stdout).toBe(result.stdout);
  const json = await review("--format", "json", "--check");
  expect(json.exitCode).toBe(2);
  expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, incomplete: 2 });
  expect(result.stdout).toContain("Showing 1 of 2");
  expect(result.stderr).toContain("Review row 1: Cannot read the CI artifact");
  expect(result.stderr).toContain("Review row 2: Invalid JSON");
  expect(result.stderr).not.toMatch(/absent.json|bad.json/);
});

it("points to the correct report format without changing the JSON error contract", async () => {
  const result = await review("--json");
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({
    schemaVersion: 1,
    status: "error",
    error: { code: "ValidationError", message: expect.stringContaining("--format json") },
  });
});

it("explains an unsupported CI summary without printing its payload", async () => {
  await write("ci/absent.json", JSON.stringify({ version: 3, name: "secret-value" }));
  await roster([missing]);
  const result = await review("--format", "json", "--check");
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).incomplete).toBe(1);
  expect(result.stderr).toContain("Review row 1: Expected a version 4 readiness summary");
  expect(result.stderr + result.stdout).not.toContain("secret-value");
});

it.each([[[]], [[app, app]], [[{ ...app, artifact: "job.json" }]], [[{ ...missing, typo: true }]]])(
  "rejects an invalid roster %j",
  async (rows) => {
    await roster(rows);
    const result = await review();
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("ValidationError");
  },
);

it("requires a self-contained candidate even for artifact-only reviews", async () => {
  await roster([missing]);
  await write("release.json", '{"items":[]}');
  expect((await review()).exitCode).toBe(1);
});

it("rejects invalid limits, ambiguous formats and write options", () => {
  const args = ["review", "projects.json", "--candidate", "release.json"];
  for (const flags of [
    ["--max-rows", "0"],
    ["--max-rows", "1", "--format", "json"],
    ["--format", "csv"],
    ["--yes"],
  ])
    expect(() => parseCliArgs([...args, ...flags])).toThrow();
  expect(() => parseCliArgs(args.slice(0, 2))).toThrow();
});

it("explains local preview failures while keeping checkout details out of the report", async () => {
  await mkdir(path.join(cwd, "shop"));
  await write("shop/regpick.config.mjs", 'throw new Error("private diagnostic")');
  await roster([app, missing]);
  const result = await review("--format", "json", "--check");
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).total).toBe(2);
  expect(result.stderr).toContain("Review row 1: Preview failed");
  expect(result.stderr).toContain("regpick help update");
  expect(result.stderr).not.toContain("regpick doctor --bases");
  await write("shop/" + LOCKFILE_NAME, "{");
  const broken = await review("--format", "json", "--check");
  expect(broken.exitCode).toBe(2);
  expect(broken.stderr).toContain("regpick doctor --bases");
  expect(result.stdout + result.stderr).not.toContain("private diagnostic");
});
