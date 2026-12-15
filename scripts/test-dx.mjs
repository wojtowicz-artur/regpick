// Exercise a built or installed CLI in an isolated, offline consumer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const bin = resolve(process.argv[2] ?? "bin/regpick.js");
const root = mkdtempSync(join(tmpdir(), "regpick dx "));
const cwd = join(root, "store app");
const write = (name, data) =>
  writeFileSync(join(cwd, name), typeof data === "string" ? data : JSON.stringify(data));
const read = (name) => readFileSync(join(cwd, name), "utf8");
const env = { ...process.env, CI: "1", REGPICK_CACHE_DIR: join(root, "cache") };
function cli(code, ...args) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 30000,
  });
  if (error) throw error;
  assert.equal(status, code, args.join(" ") + "\n" + stderr + stdout);
  return args.includes("--json") ? JSON.parse(stdout) : stdout + stderr;
}
function snapshot(dir = cwd) {
  return Object.fromEntries(
    readdirSync(dir, { withFileTypes: true }).map((entry) => {
      const file = join(dir, entry.name);
      return [entry.name, entry.isDirectory() ? snapshot(file) : readFileSync(file, "base64")];
    }),
  );
}
function unchanged(check) {
  const before = snapshot();
  const result = check();
  assert.deepEqual(snapshot(), before);
  return result;
}
const file = "src/components/ui/button.tsx";
const source = (size, tone = "blue") =>
  `export const tone = "${tone}";\n\nexport const size = ${size};\n`;
function release(size, version) {
  write("r/button.json", {
    name: "button",
    type: "registry:ui",
    files: [{ path: "ui/button.tsx", type: "registry:ui", content: source(size) }],
    cssVars: { light: { radius: size + "px" } },
  });
  write("catalog.json", {
    items: [
      {
        name: "palette",
        files: [],
        jsonProperties: [{ path: "tokens.json", pointer: "/theme/radius", value: size }],
        dependencies: ["design-tokens@" + version],
      },
    ],
  });
}
try {
  mkdirSync(join(cwd, "r"), { recursive: true });
  write("components.json", {
    tailwind: { css: "./globals.css", cssVariables: true },
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@team": "r/{name}.json" },
  });
  write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
  write("regpick.config.json", { install: { jsonTargets: ["tokens.json"] } });
  write("globals.css", ":root { --brand: teal; }\n");
  write("tokens.json", { theme: { local: true }, private: "keep me" });
  write("package.json", { private: true, dependencies: { "design-tokens": "^1.0.0" } });
  release(8, "^1.0.0");
  console.log("CLI", cli(0, "--version").trim());
  for (const selection of [["@team/button"], ["./catalog.json", "palette"]]) {
    unchanged(() => cli(0, "preview", "add", ...selection, "--portable", "--offline", "--json"));
    cli(0, "add", ...selection, "--portable", "--offline", "--yes");
  }
  assert.equal(read(file), source(8));
  assert.equal(JSON.parse(read("tokens.json")).theme.radius, 8);
  assert.match(read("globals.css"), /--radius:\s*8px/);
  console.log("PASS Install from two registries with portable originals and shared documents");
  write(file, source(8, "local"));
  release(12, "^2.0.0");
  const conflicts = unchanged(() =>
    cli(2, "conflicts", "update", "--merge", "--check", "--offline", "--json"),
  );
  assert.match(JSON.stringify(conflicts), /design-tokens/);
  assert.doesNotMatch(JSON.stringify(conflicts), /keep me/);
  console.log("PASS Block incompatible packages without exposing unrelated JSON");
  release(12, "^1.0.0");
  const preview = () =>
    unchanged(() => cli(1, "update", "--merge", "--check", "--offline", "--json"));
  const plan = preview();
  assert.match(plan.planId, /^[0-9a-f]{64}$/);
  assert.equal(preview().planId, plan.planId);
  const apply = (code, id) =>
    cli(code, "update", "--merge", "--offline", "--expect-plan", id, "--yes");
  write("tokens.json", read("tokens.json").replace("keep me", "local edit"));
  assert.match(
    unchanged(() => apply(1, plan.planId)),
    /no longer matches --expect-plan/,
  );
  console.log("PASS Refuse stale approval across all resources");
  const next = preview();
  assert.notEqual(next.planId, plan.planId);
  apply(0, next.planId);
  assert.equal(read(file), source(12, "local"));
  assert.match(read("globals.css"), /--radius:\s*12px/);
  assert.match(read("globals.css"), /--brand: teal/);
  assert.deepEqual(JSON.parse(read("tokens.json")), {
    theme: { local: true, radius: 12 },
    private: "local edit",
  });
  unchanged(() => cli(0, "update", "--merge", "--check", "--offline", "--json"));
  console.log("PASS Apply once, keep local edits and verify a clean repeat");
  cli(0, "remove", "palette", "--yes");
  cli(0, "remove", "@team/button", "--yes");
  assert.deepEqual(JSON.parse(read("tokens.json")), {
    theme: { local: true },
    private: "local edit",
  });
  assert.equal(read(file), source(12, "local"));
  assert.match(read("globals.css"), /--brand: teal/);
  assert.doesNotMatch(read("globals.css"), /--radius/);
  console.log("PASS Remove managed values while retaining local source and settings");
} finally {
  rmSync(root, { recursive: true, force: true });
}
