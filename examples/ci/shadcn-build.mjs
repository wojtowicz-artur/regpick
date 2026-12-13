// Run from a built Regpick checkout with the path to an installed shadcn package.
// All application and registry files live in a temporary directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (!process.argv[2]) throw Error("Pass the shadcn package directory.");
const shadcn = resolve(process.argv[2]);
const reference = JSON.parse(readFileSync(join(shadcn, "package.json"), "utf8"));
assert.equal(reference.name, "shadcn");
const regpick = process.argv[3]
  ? resolve(process.argv[3])
  : fileURLToPath(new URL("../../", import.meta.url));
const cli = join(regpick, "bin/regpick.js");
const { reviewTable, summarizeCandidate } = await import(
  pathToFileURL(join(regpick, "dist/review.mjs")).href
);
const root = mkdtempSync(join(tmpdir(), "regpick-build-"));
const author = join(root, "author");
const candidate = join(author, "release.json");
const read = (file) => readFileSync(file, "utf8");
function write(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
}
function run(cwd, expected, ...args) {
  const child = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    timeout: 30000,
    env: {
      ...process.env,
      CI: "1",
      NO_COLOR: "1",
      REGPICK_CACHE_DIR: join(root, "cache"),
      npm_config_offline: "true",
      npm_config_ignore_scripts: "true",
    },
  });
  if (child.error) throw child.error;
  assert.equal(child.status, expected, child.stderr || child.stdout);
  return child.stdout;
}
const json = (cwd, code, ...args) => JSON.parse(run(cwd, code, cli, ...args, "--json"));
const item = (name, registryDependencies = []) => ({
  name,
  type: "registry:ui",
  registryDependencies,
  files: [{ type: "registry:ui", path: "ui/" + name + ".tsx" }],
});
function build(height, complete) {
  const items = [
    item("button", ["@shared/icon"]),
    item("dialog", complete ? ["@acme/button"] : []),
    item("command", ["@acme/dialog"]),
  ];
  write(join(author, "registry.json"), { name: "acme", homepage: "https://example.org", items });
  write(
    join(author, "ui/button.tsx"),
    'export { Icon } from "@/components/ui/icon"\nexport const tone = "blue"\n\nexport const height = ' +
      height +
      "\n",
  );
  write(join(author, "ui/dialog.tsx"), 'export { height } from "@/components/ui/button"\n');
  write(join(author, "ui/command.tsx"), 'export { height } from "@/components/ui/dialog"\n');
  run(author, 0, join(shadcn, reference.bin), "build", "--output", "public/r");
}
function icon(cwd, size) {
  const data = item("icon");
  data.files[0].content = "export const Icon = " + size + "\n";
  write(join(cwd, "shared/icon.json"), data);
}
function install(project, size = 16) {
  const cwd = join(root, project);
  write(join(cwd, "package.json"), { name: project, private: true });
  write(join(cwd, "tsconfig.json"), { compilerOptions: { paths: { "@/*": ["./src/*"] } } });
  write(join(cwd, "components.json"), {
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@acme": "r/{name}.json", "@shared": "shared/{name}.json" },
  });
  cpSync(join(author, "public/r"), join(cwd, "r"), { recursive: true });
  icon(cwd, size);
  run(cwd, 0, cli, "add", "@acme/command", "--yes", "--portable", "--offline");
  // No fallback to the old registry should be needed during candidate review.
  rmSync(join(cwd, "r"), { recursive: true, force: true });
  return cwd;
}
const source = (cwd, name) => join(cwd, "src/components/ui/" + name + ".tsx");
function review(cwd, id, file = candidate, expected = 1) {
  const inputs = [source(cwd, "button"), source(cwd, "icon"), join(cwd, "regpick.lock.json")];
  const before = inputs.map(read);
  const doctor = json(cwd, 0, "doctor");
  const result = json(
    cwd,
    expected,
    "update",
    "--registry",
    "@acme",
    "--candidate",
    file,
    "--offline",
    "--merge",
    "--check",
  );
  assert.deepEqual(inputs.map(read), before);
  assert.equal(result.candidateId, id);
  assert.deepEqual(result.scope, { components: 4, registries: 2 });
  assert.equal(result.planId, undefined);
  assert.equal(result.externalDependencies.length, 1);
  assert.equal(result.externalDependencies[0].name, "@shared/icon");
  assert.equal(result.externalDependencies[0].status, "resolved");
  const summary = summarizeCandidate(result, doctor);
  assert.equal(summary.version, 3);
  assert.doesNotMatch(JSON.stringify(summary), /@shared|@acme|icon|tsx/);
  return summary;
}
function compare(store, dashboard, id) {
  return reviewTable(
    [
      { project: "Store", owner: "Commerce", summary: store },
      { project: "Dashboard", owner: "Platform", summary: dashboard },
    ],
    id,
    { requireExternalRevisions: true },
  );
}
try {
  write(join(author, "package.json"), { name: "author", private: true });
  build(40, true);
  const store = install("store");
  const dashboard = install("dashboard");
  const button = source(store, "button");
  const glyph = source(dashboard, "icon");
  write(button, read(button).replace("blue", "green"));
  write(glyph, read(glyph).replace("16", "18"));

  const selection = ["public/r", "--format", "shadcn", "--registry", "@acme"];
  // Both applications can be current relative to their own mirrors and
  // still be evaluating the candidate against different icon releases.
  const baseline = join(author, "baseline.json");
  run(author, 0, cli, "pack", ...selection, baseline);
  const baselineId = createHash("sha256").update(readFileSync(baseline)).digest("hex");
  const current = review(store, baselineId, baseline, 0);
  const same = compare(current, review(dashboard, baselineId, baseline, 0), baselineId);
  assert.equal(same.ok, true);
  assert.deepEqual(same.external, { shared: 1, different: 0, retained: 0 });
  const rebuilt = install("dashboard-rebuilt", 24);
  const divergent = compare(current, review(rebuilt, baselineId, baseline, 0), baselineId);
  assert.equal(divergent.current, 2);
  assert.equal(divergent.passedDoctor, 2);
  assert.equal(divergent.ok, false);
  assert.deepEqual(divergent.external, { shared: 1, different: 1, retained: 0 });
  console.log(
    "Both projects are current. Their mirrors supplied different revisions of the same dependency.",
  );
  console.log(divergent.markdown);

  build(44, false);
  const bad = json(author, 1, "validate", ...selection);
  assert.deepEqual(bad.build.blocked, ["@acme/command", "@acme/dialog"]);
  assert.equal(bad.issues[0].dependency, "@acme/button");
  run(author, 1, cli, "pack", ...selection);
  assert.ok(!existsSync(candidate));
  console.log(
    "The build passed. Regpick found a missing @acme/button dependency in dialog that also affects command.",
  );

  build(44, true);
  const check = json(author, 0, "validate", ...selection);
  assert.deepEqual(check.build.externalDependencies, ["@shared/icon"]);
  run(author, 0, cli, "pack", ...selection);
  const id = createHash("sha256").update(readFileSync(candidate)).digest("hex");
  assert.equal(id, check.build.candidateId);
  const merge = review(store, id);
  assert.equal(merge.outcome, "merge");
  const ready = review(dashboard, id);
  assert.equal(ready.outcome, "ready");
  assert.deepEqual(ready.externalDependencies, merge.externalDependencies);
  icon(dashboard, 24);
  const conflict = review(dashboard, id);
  assert.equal(conflict.outcome, "conflict");
  console.log(
    "The candidate stayed the same. Updating @shared/icon from 16 to 24 conflicted with the dashboard's local value of 18.",
  );
  const report = compare(merge, conflict, id);
  assert.deepEqual(report.external, { shared: 1, different: 1, retained: 0 });
  assert.doesNotMatch(report.markdown, /@acme|@shared|icon|tsx/);
  assert.equal(report.assessed, 2);
  assert.equal(report.passedDoctor, 2);
  assert.equal(report.ok, false);
  console.log(report.markdown);
} finally {
  rmSync(root, { recursive: true, force: true });
}
