// Exercise a real shadcn Button in two disposable repositories. Never run the
// application or its config. Only read selected, committed files from HEAD.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [checkout, button, cliPath] = process.argv.slice(2);
assert(checkout && button, "Expected <checkout> <relative/path/to/button.tsx> [cli.js]");
assert(
  /^(?:[\w@#(). -]+\/)*button\.tsx$/.test(button) && !button.split("/").includes(".."),
  "Use a project-relative button.tsx path with forward slashes",
);
const bin = cliPath
  ? resolve(cliPath)
  : fileURLToPath(new URL("../../bin/regpick.js", import.meta.url));
// Do not inherit a repository or index supplied by a parent Git hook.
const env = { ...process.env };
for (const key of [
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
])
  delete env[key];
const source = (...args) => execFileSync("git", args, { env, cwd: checkout, encoding: "utf8" });
const revision = source("rev-parse", "HEAD").trim();
const prefix = source("rev-parse", "--show-prefix").trimEnd();
const fromGit = (file) => source("show", revision + ":" + prefix + file);
const config = JSON.parse(fromGit("components.json"));
const base = fromGit(button);
const local = base.replace('data-slot="button"', 'data-slot="button" data-local="kept"');
assert(local !== base, 'Expected data-slot="button" in the component');
const upstream = "\nexport const pilotRevision = 2;\n";
const root = mkdtempSync(join(tmpdir(), "regpick checkout "));
const original = join(root, "original");
let cwd = original;
const git = (...args) =>
  execFileSync("git", ["-c", "core.autocrlf=false", ...args], {
    env,
    cwd,
    encoding: "utf8",
  }).trim();
const read = (file) => readFileSync(join(cwd, file), "utf8");
const write = (file, value) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
};
const commit = () => {
  git("add", "-A");
  git(
    "-c",
    "user.name=Pilot",
    "-c",
    "user.email=pilot@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "commit",
    "-qm",
    "Pilot",
  );
};
const changed = () => git("status", "--porcelain", "--untracked-files=all");
const clean = () => assert.equal(changed(), "");
function cli(code, ...args) {
  const start = performance.now();
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 30000,
    env: {
      ...env,
      CI: "1",
      REGPICK_CACHE_DIR: join(root, cwd === original ? "cache" : "fresh"),
    },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, code, args.join(" ") + "\n" + result.stderr);
  console.log(
    args.filter((arg) => !/^[a-f0-9]{64}$/.test(arg)).join(" "),
    "exit",
    result.status,
    Math.round(performance.now() - start),
    "ms",
  );
  return args.includes("--json") ? JSON.parse(result.stdout) : result.stdout + result.stderr;
}
const release = (content) =>
  write("r/button.json", {
    name: "button",
    type: "registry:ui",
    files: [{ path: "ui/button.tsx", type: "registry:ui", content }],
  });
try {
  mkdirSync(cwd);
  git("init", "-q");
  console.log("Commit", revision, "Regpick", cli(0, "--version").trim());
  write("components.json", { ...config, registries: { "@pilot": "r/{name}.json" } });
  for (const file of source("ls-tree", "--name-only", revision, "--", ".").split("\n")) {
    if (/^tsconfig(?:\.[\w-]+)*\.json$/.test(file)) write(file, fromGit(file));
  }
  // Split button implementations often keep variants in a sibling module.
  const folder = button.slice(0, button.lastIndexOf("/") + 1);
  for (const file of source(
    "ls-tree",
    "-r",
    "--name-only",
    "-z",
    revision,
    "--",
    folder || ".",
  ).split("\0")) {
    if (file.startsWith(folder) && /^[\w.-]+\.tsx?$/.test(file.slice(folder.length)))
      write(file, fromGit(file));
  }
  assert(read(button) === base);
  // --from reads the registry and the original from the same Git tree.
  release(base + upstream);
  commit();
  const track = ["track", "@pilot/button", "--from", "HEAD", "--portable", "--offline"];
  const mismatch = cli(1, ...track, "--dry-run", "--json");
  assert.equal(mismatch.components[0].files[0].evidence, "mismatch");
  release(base);
  commit();
  write(button, local);
  const proof = cli(0, ...track, "--dry-run", "--json");
  assert.equal(proof.components[0].files[0].evidence, "git");
  cli(0, ...track, "--yes");
  assert(read(button) === local);
  release(base + upstream);
  commit();
  const preview = () => cli(1, "update", "--merge", "--check", "--offline", "--json");
  const plan = preview();
  clean();
  if (!plan.planId) throw new Error(plan.error?.message ?? "Missing update plan");
  assert.match(plan.planId, /^[a-f0-9]{64}$/);
  assert.equal(plan.components[0].files.details[0].action, "merge");
  assert.equal(plan.components[0].files.details[0].path, button);
  const clone = join(root, "clone");
  git("clone", "-q", "--no-local", cwd, clone);
  cwd = clone;
  assert.equal(preview().planId, plan.planId);
  clean();
  const apply = (code) =>
    cli(code, "update", "--merge", "--offline", "--expect-plan", plan.planId, "--yes");
  write(button, local + "\n");
  const before = changed();
  assert.match(apply(1), /no longer matches/);
  assert.equal(changed(), before);
  assert(read(button) === local + "\n");
  write(button, local);
  clean();
  apply(0);
  assert(read(button) === local + upstream);
  assert.deepEqual(
    git("diff", "--name-only").split("\n").sort(),
    [button, "regpick.lock.json"].sort(),
  );
  const added = git("ls-files", "--others", "--exclude-standard").split("\n");
  assert.equal(added.length, 1);
  assert(added.every((file) => /^\.regpick\/bases\/[a-f0-9]{64}$/.test(file)));
  commit();
  cli(0, "update", "--merge", "--check", "--offline", "--json");
  clean();
  release(base.replace('data-slot="button"', 'data-slot="server"') + upstream);
  commit();
  const report = cli(2, "conflicts", "update", "--merge", "--check", "--offline", "--json");
  assert(JSON.stringify(report).includes(button));
  clean();
  cli(0, "remove", "@pilot/button", "--yes");
  assert(read(button) === local + upstream);
  console.log("PASS Git adoption, clone, stale plan, merge, conflict and removal");
} finally {
  rmSync(root, { recursive: true, force: true });
}
