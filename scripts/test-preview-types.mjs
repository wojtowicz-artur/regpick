// End-to-end tests for the optional, local TypeScript check over real previews.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "regpick-typecheck-"));
const cwd = mkdtempSync(join(root, "consumer-"));
const run = {
  cwd,
  encoding: "utf8",
  timeout: 30000,
  env: { ...process.env, REGPICK_CACHE_DIR: join(root, "cache"), CI: "1", NO_COLOR: "1" },
};
const cli = (...args) =>
  execFileSync(process.execPath, [resolve("bin/regpick.js"), ...args, "--offline"], run);
const preview = (...args) => JSON.parse(cli(...args, "--diff", "--json"));
const write = (file, value) =>
  writeFileSync(join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
function snapshot() {
  const files = readdirSync(cwd, { recursive: true, withFileTypes: true });
  return files.map((entry) => {
    const file = join(entry.parentPath, entry.name);
    return [file, entry.isFile() ? readFileSync(file, "utf8") : null];
  });
}
function check(plan, status, message) {
  const before = snapshot();
  const result = spawnSync(
    process.execPath,
    [resolve("examples/ci/typecheck.mjs"), "tsconfig.app.json"],
    {
      ...run,
      input: JSON.stringify(plan),
    },
  );
  assert.ifError(result.error);
  assert.deepEqual(snapshot(), before);
  assert.equal(result.status, status, result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, message);
}
function builtIn(args, status, expected) {
  const before = snapshot();
  const result = spawnSync(
    process.execPath,
    [
      resolve("bin/regpick.js"),
      ...args,
      "--offline",
      "--typecheck",
      "--tsconfig",
      "tsconfig.app.json",
      "--json",
    ],
    run,
  );
  assert.ifError(result.error);
  assert.deepEqual(snapshot(), before);
  assert.equal(result.status, status, result.stdout + result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.typecheck?.status, expected, result.stdout);
  return plan;
}
const button = "export const tone = 'default'\n\nexport const size = 40\n";
const item = (content) => ({
  name: "button",
  files: [{ path: "button.ts", target: "src/button.ts", content }],
});
try {
  mkdirSync(join(root, "node_modules"));
  symlinkSync(
    resolve("node_modules/typescript"),
    join(root, "node_modules/typescript"),
    "junction",
  );
  write("tsconfig.app.json", {
    compilerOptions: {
      target: "es2022",
      module: "esnext",
      moduleResolution: "bundler",
      strict: true,
      paths: { "@/*": ["./src/*"] },
      skipLibCheck: true,
      types: [],
      noCheck: true,
    },
    include: ["src"],
  });
  // Keep the author's sources outside the consumer tsconfig include glob.
  // Request only the dependent component so a missing edge cannot go unnoticed.
  mkdirSync(join(cwd, "registry"));
  write("registry/button.ts", "export const Button = 1");
  write("registry/dialog.ts", 'import { Button } from "./button"\nexport const Dialog = Button');
  execFileSync(
    process.execPath,
    [resolve("bin/regpick.js"), "pack", "registry", "native.json"],
    run,
  );
  check(preview("add", "native.json", "dialog"), 0, /checked in memory: 2/);

  const widget = item("export { ScrollArea } from '@/ui/scroll-area'\r\n");
  write("catalog.json", widget);
  const add = ["add", "catalog.json", "button"];
  assert.equal(builtIn(add, 1, "failed").typecheck.diagnostics[0].code, 2307);
  check(preview(...add), 1, /TS2307.*scroll-area/);
  widget.files.push({
    path: "scroll-area.ts",
    target: "src/ui/scroll-area.ts",
    content: "export const ScrollArea = 1",
  });
  write("catalog.json", widget);
  const complete = preview(...add);
  assert.equal(builtIn([...add, "--yes"], 0, "passed").typecheck.checkedFiles, 2);
  check(complete, 0, /checked in memory: 2/);
  write("catalog.json", {
    ...widget,
    files: [
      ...widget.files,
      { path: "button.css", target: "src/button.css", content: ".button {}" },
    ],
  });
  assert.equal(builtIn(add, 0, "passed").typecheck.checkedFiles, 2);
  write("regpick.config.json", { install: { jsonTargets: ["theme.json"] } });
  write("theme.json", { theme: {} });
  write("catalog.json", {
    ...widget,
    jsonProperties: [{ path: "theme.json", pointer: "/theme/radius", value: 8 }],
  });
  assert.match(builtIn(add, 1, "incomplete").typecheck.reason, /JSON/);
  write("catalog.json", widget);
  check(JSON.parse(cli(...add, "--dry-run", "--json")), 2, /patch is unavailable/);
  check(
    { ...complete, packages: { dependencies: ["react"], devDependencies: [] } },
    2,
    /package changes/,
  );
  check({ ...complete, skipped: ["skipped.ts"] }, 2, /skipped files/);
  check({ ...complete, schemaVersion: 999 }, 2, /preview/);
  const unsafe = structuredClone(complete);
  unsafe.components[0].files.details[0].path = "../outside.ts";
  check(unsafe, 2, /project-relative/);
  write("catalog.json", item(button));
  cli(...add, "--save-base", "--yes");
  write("src/button.ts", button.replace("default", "local"));
  write(
    "src/consumer.ts",
    "import { tone, size } from './button'\nconst selected: 'local' = tone\nconst height: 44 = size\n",
  );
  const candidate = ["update", "--registry", "catalog.json", "--candidate", "next.json", "--merge"];
  write("next.json", item(button.replace("40", "44")));
  const merge = preview(...candidate);
  assert.equal(merge.components[0].files.details[0].action, "merge");
  builtIn(candidate, 0, "passed");
  check(merge, 0, /checked in memory: 1/);
  write("next.json", item(button.replace("40", "48")));
  const failed = builtIn(candidate, 1, "failed");
  assert.equal(failed.typecheck.diagnostics[0].code, 2322);
  assert.equal(failed.typecheck.diagnostics[0].file, "src/consumer.ts");
  check(preview(...candidate), 1, /TS2322/);
  write("next.json", item(button.replace("default", "upstream")));
  builtIn(candidate, 1, "incomplete");
  check(preview(...candidate), 2, /conflicts/);
  write("src/button.ts", button.replace("40", "34"));
  check(merge, 2, /match/);
  console.log(
    "Verified in-memory TypeScript checks for adds, candidates, merged edits and incomplete previews.",
  );
} finally {
  rmSync(root, { force: true, recursive: true });
}
