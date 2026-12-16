// Build seven isolated consumers and leave one expected CI job absent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRegpick } from "regpick";
import { evaluateReadiness, renderReadinessMarkdown, summarizeReadiness } from "regpick/review";

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("regpick/package.json")), "bin/regpick.js");
const root = mkdtempSync(join(tmpdir(), "regpick-readiness-"));
const source = (size) => "export const tone = 'default'\n\nexport const size = " + size + "\n";
const catalog = (size) =>
  JSON.stringify({
    name: "private-button",
    files: [
      {
        path: "button.ts",
        target: "src/button.ts",
        content: source(size),
      },
    ],
  });
const candidate = catalog(44);
const expected = createHash("sha256").update(candidate).digest("hex");

async function consumer(project, owner, mode, pluginVersion) {
  const cwd = join(root, project);
  mkdirSync(cwd);
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Demo",
        "-c",
        "user.email=demo@example.invalid",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd },
    );
  if (pluginVersion) {
    write(
      "regpick.config.mjs",
      `export default { plugins: [{
      type: "file-transform", apiVersion: 1, name: "private-banner",
      version: ${JSON.stringify(pluginVersion)}, transform: () => null,
    }] }`,
    );
  }
  write("catalog.json", mode === "current" ? candidate : catalog(40));
  write("candidate.json", candidate);
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: { target: "es2022", module: "esnext", skipLibCheck: true, types: [] },
      include: ["src"],
    }),
  );
  execFileSync(
    process.execPath,
    [
      cli,
      "add",
      "catalog.json",
      "private-button",
      "--offline",
      "--yes",
      mode === "private" ? "--save-base" : "--portable",
    ],
    { cwd, env: { ...process.env, CI: "1" } },
  );
  write(
    "src/app.ts",
    "import {size} from './button'; const pixels: " +
      (mode === "error" ? "40" : "number") +
      " = size;",
  );
  if (mode === "merge") write("src/button.ts", source(40).replace("default", "custom"));
  if (mode === "conflict") write("src/button.ts", source(38));
  git("init", "-q");
  git("add", "--", ".");
  git("commit", "-qm", "install");
  const client = createRegpick({ cwd, offline: true });
  const preview = await client.planUpdate({
    registry: "catalog.json",
    candidate: "candidate.json",
    merge: true,
    explain: true,
    typecheck: true,
  });
  const summary = summarizeReadiness(preview, await client.doctor({ bases: true }));
  assert.doesNotMatch(JSON.stringify(summary), /private-button|private-banner|src\/|catalog.json/);
  assert.equal(git("status", "--porcelain").length, 0);
  return { project, owner, summary };
}

try {
  process.env.REGPICK_CACHE_DIR = join(root, "cache");
  mkdirSync(join(root, "node_modules"));
  symlinkSync(
    dirname(require.resolve("typescript/package.json")),
    join(root, "node_modules/typescript"),
    "junction",
  );
  const rows = [
    await consumer("Store", "Commerce", "merge"),
    await consumer("Docs", "Design", "current"),
    await consumer("Portal", "Web", "error"),
    await consumer("Dashboard", "Web", "conflict"),
    await consumer("Admin", "Platform", "private"),
    await consumer("Billing", "Finance", "current", "1"),
    await consumer("Invoices", "Finance", "current", "2"),
    { project: "Mobile", owner: "Apps" },
  ];
  const result = evaluateReadiness(rows, expected);
  // Mix local previews with CI summaries for the same candidate.
  writeFileSync(join(root, "release.json"), candidate);
  const projects = rows.map(({ project, owner, summary }, index) => {
    if (index < 3) return { project, owner, cwd: project, registry: "catalog.json" };
    const artifact = project + ".json";
    if (summary) writeFileSync(join(root, artifact), JSON.stringify(summary));
    return { project, owner, artifact };
  });
  const review = (roster, ...args) => {
    writeFileSync(join(root, "projects.json"), JSON.stringify(roster));
    return execFileSync(
      process.execPath,
      [cli, "review", "projects.json", "--candidate", "release.json", "--offline", ...args],
      { cwd: root, encoding: "utf8" },
    );
  };
  assert.equal(review(projects), renderReadinessMarkdown(result));
  const passing = JSON.parse(review(projects.slice(0, 2), "--format", "json", "--check"));
  assert.equal(passing.ok, true);
  assert.equal(passing.ready, 1);
  assert.equal(passing.current, 1);
  console.log(renderReadinessMarkdown(result));
  assert.deepEqual(
    result.rows.map((row) => row.decision),
    ["ready", "current", "blocked", "blocked", "blocked", "blocked", "blocked", "incomplete"],
  );
  assert.equal(result.rows[0].status, "merge");
  assert.equal(result.rows[2].typecheck, "failed");
  assert.equal(result.rows[3].counts.conflicts, 1);
  assert.equal(result.rows[4].bases, "not_ready");
  assert.deepEqual(result.rows[5].blockers, ["drift"]);
  assert.deepEqual(result.rows[6].blockers, ["drift"]);
  assert.equal(result.ok, false);
  assert.equal(evaluateReadiness(rows.slice(0, 2), expected).ok, true);
} finally {
  rmSync(root, { recursive: true, force: true });
}
