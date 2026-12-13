// Reproduce a release review using six synthetic consumers and the installed CLI.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewTable, summarizeUpdate } from "regpick/review";

const script = fileURLToPath(new URL("review.mjs", import.meta.url));
const pkg = createRequire(import.meta.url).resolve("regpick/package.json");
const cli = join(dirname(pkg), "bin/regpick.js");
const root = mkdtempSync(join(tmpdir(), "regpick-review-"));
const run = (cwd, options = {}) => ({
  cwd,
  env: { ...process.env, REGPICK_CACHE_DIR: join(root, "cache"), CI: "1", NO_COLOR: "1" },
  encoding: "utf8",
  timeout: 20000,
  ...options,
});
const write = (file, data) =>
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
const button = "export const tone = 'indigo'\n\nexport const minimum = 40\n";
const release = (next) => ({
  items: [
    {
      name: "focus-ring",
      files: [
        {
          path: "focus.ts",
          target: "src/focus.ts",
          content: "export const spacing = " + (next ? 3 : 2) + "\n",
        },
      ],
    },
    {
      name: "button",
      registryDependencies: ["focus-ring"],
      dependencies: [next ? "react@^19.0.0" : "react@>=18 <20"],
      files: [
        {
          path: "button.ts",
          target: "src/button.ts",
          content: next ? button.replace("40", "44") : button,
        },
      ],
    },
  ],
});
const projects = [
  ["Store", "Commerce", "ready"],
  ["Dashboard", "Platform", "merge"],
  ["Checkout", "Payments", "conflict"],
  ["Second clone", "Platform", "missing_base"],
  ["Portal", "Partners", "dependency_conflict"],
  ["Catalog", "Discovery", "untracked"],
];
try {
  const rows = [];
  const candidate = join(root, "release.json");
  write(candidate, release(true));
  const digest = createHash("sha256").update(readFileSync(candidate)).digest("hex");
  for (const [project, owner, expected] of projects) {
    const cwd = join(root, project);
    const target = join(cwd, "src/button.ts");
    mkdirSync(dirname(target), { recursive: true });
    write(join(cwd, "package.json"), {
      private: true,
      dependencies: { react: expected === "dependency_conflict" ? "^18.3.1" : "^19.0.0" },
    });
    write(join(cwd, "registry.json"), release(false));
    if (expected !== "untracked") {
      const storage = expected === "missing_base" ? [] : ["--save-base"];
      execFileSync(
        process.execPath,
        [cli, "add", "registry.json", "button", "--offline", "--yes", ...storage],
        run(cwd),
      );
    }
    const local =
      expected === "merge" || expected === "missing_base"
        ? button.replace("indigo", "green")
        : expected === "conflict"
          ? button.replace("40", "36")
          : button;
    write(target, local);
    const result = spawnSync(
      process.execPath,
      [
        cli,
        "update",
        "--merge",
        "--check",
        "--offline",
        "--registry",
        "registry.json",
        "--candidate",
        candidate,
        "--json",
      ],
      run(cwd),
    );
    const data = JSON.parse(result.stdout);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(readFileSync(target, "utf8"), local);
    const summary = summarizeUpdate(data);
    assert.equal(summary.outcome, expected, JSON.stringify(data));
    if (data.candidateId) assert.equal(data.candidateId, digest);
    const exported = spawnSync(
      process.execPath,
      [script, "--export"],
      run(cwd, { input: result.stdout }),
    );
    assert.equal(exported.status, 1, exported.stderr);
    assert.deepEqual(JSON.parse(exported.stdout), summary);
    const artifact = project + ".json";
    write(join(root, artifact), summary);
    rows.push({ project, owner, artifact, summary });
  }
  write(
    join(root, "roster.json"),
    rows.map(({ project, owner, artifact }) => ({ project, owner, artifact })),
  );
  const report = reviewTable(rows, digest);
  assert.equal(report.assessed, 5);
  assert.equal(report.current, 0);
  const review = spawnSync(
    process.execPath,
    [script, "--collect", "roster.json", "--candidate-id", digest],
    run(root),
  );
  assert.equal(review.status, 1, review.stderr);
  assert.equal(review.stdout, report.markdown);
  process.stdout.write(report.markdown);
} finally {
  rmSync(root, { recursive: true, force: true });
}
