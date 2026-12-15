// Optional interoperability test. Install the reference CLI outside this project
// so its engine requirements never become Regpick's minimum Node version.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execa } from "execa";

if (!process.argv[2]) throw new Error("Pass the installed shadcn package directory.");
const shadcn = resolve(process.argv[2]);
const reference = JSON.parse(await readFile(join(shadcn, "package.json"), "utf8"));
assert.equal(reference.name, "shadcn");
const regpick = resolve(process.argv[3] ?? ".", "bin/regpick.js");
const root = await mkdtemp(join(tmpdir(), "regpick-interoperability-"));
const cwd = join(root, "packages", "design");
const run = execa({
  cwd,
  env: {
    CI: "1",
    NO_COLOR: "1",
    REGPICK_CACHE_DIR: join(root, "cache"),
    REGISTRY_URL: "http://127.0.0.1:1/r",
    npm_config_offline: "true",
    npm_config_ignore_scripts: "true",
  },
});
const git = async (...args) =>
  (
    await run("git", [
      "-c",
      "user.name=Regpick Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "core.autocrlf=false",
      ...args,
    ])
  ).stdout;
const cli = async (...args) => (await run(process.execPath, [regpick, ...args])).stdout;
const read = (file) => readFile(join(cwd, file), "utf8");
const write = (file, value) =>
  writeFile(join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
const original =
  'import { cn } from "@/lib/utils"\n\nexport const tone = "indigo"\n\nexport const size = 40\n';
const item = (size, spacing) => ({
  name: "button",
  type: "registry:ui",
  files: [
    { type: "registry:ui", path: "ui/button.tsx", content: original.replace("40", size) },
    {
      type: "registry:ui",
      path: "ui/focus.ts",
      content: "export const spacing = " + spacing + "\n",
    },
  ],
});
const button = "src/components/ui/button.tsx";
const focus = "src/components/ui/focus.ts";
// Use real shadcn package resolution, backed by local npm workspaces so
// that even an empty cache can run this fixture without registry access.
async function checkBuiltIn(config, rsc, names) {
  const project = join(root, "shadcn-" + rsc + "-" + names[0]);
  const clone = project + "-clone";
  const write = async (file, value) => {
    await mkdir(dirname(join(project, file)), { recursive: true });
    await writeFile(join(project, file), typeof value === "string" ? value : JSON.stringify(value));
  };
  const path = (name) => "src/components/ui/" + name + ".tsx";
  const text = (cwd, name) => readFile(join(cwd, path(name)), "utf8");
  const check = (cwd, ...args) =>
    run(process.execPath, [regpick, ...args, "--offline"], { cwd, reject: false });
  const dir = (name) => "r/" + name + ".json";
  const directive = '"use client"\n\n';
  const content = original.replace("@/lib/utils", "cn");
  const manifest = (name, value) => ({
    name,
    type: "registry:ui",
    dependencies: ["cn@0.5.2"],
    files: [{ type: "registry:ui", path: "ui/" + name + ".tsx", content: directive + value }],
  });
  const settings = { ...config, rsc };
  await write("components.json", settings);
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["./src/*"] } } });
  await write("src/global.css", '@import "tailwindcss";\n');
  await write(".gitignore", "node_modules/\n");
  await write("package.json", {
    name: "fixture",
    private: true,
    workspaces: ["packages/*"],
    dependencies: { tailwindcss: "^4.1.0", cn: "0.5.2" },
  });
  for (const [name, version] of [
    ["cn", "0.5.2"],
    ["tailwindcss", "4.1.0"],
  ])
    await write("packages/" + name + "/package.json", { name, version, private: true });
  for (const name of names) await write(dir(name), manifest(name, content));
  await run(
    process.execPath,
    [join(shadcn, reference.bin), "add", ...names.map((name) => "./" + dir(name)), "--yes"],
    { cwd: project },
  );
  const originals = await Promise.all(names.map((name) => text(project, name)));
  assert.equal(originals[0], (rsc ? directive : "") + content);
  assert.equal(originals[1], directive + content);
  await write("components.json", { ...settings, registries: { "@shadcn": "r/{name}.json" } });
  const track = ["track", "@shadcn", ...names.toReversed(), "--portable"];
  const dry = await check(project, ...track, "--dry-run", "--json");
  assert.equal(JSON.parse(dry.stdout).status, rsc ? "ready" : "unverified");
  if (!rsc) {
    const blocked = JSON.parse(dry.stdout).components.find((item) => item.action === "blocked");
    assert.equal(blocked.files[0].needsInstallationCommit, true);
  }
  await git("-C", project, "init", "-q");
  const commit = async (message) => {
    await git("-C", project, "add", "--", ".");
    await git("-C", project, "commit", "-qm", message);
  };
  await commit("Install the built-in style");
  const target = names[1];
  const local = originals[1].replace("indigo", "green");
  await write(path(target), local);
  assert.equal((await check(project, ...track, "--yes")).exitCode, 1);
  const adoption = await check(project, ...track, "--from", "HEAD", "--yes");
  assert.equal(adoption.exitCode, 0, adoption.stderr);
  assert.equal(await text(project, target), local);
  await commit("Record the verified originals");
  await git("clone", "--no-local", "-q", project, clone);
  for (const selection of [names, names.toReversed(), [target]]) {
    const current = await check(clone, "update", ...selection, "--merge", "--check", "--json");
    assert.equal(current.exitCode, 0, current.stdout);
    assert.equal(JSON.parse(current.stdout).reason, "no_updates");
  }
  await write(dir(target), manifest(target, content.replace("40", "48")));
  await cp(join(project, dir(target)), join(clone, dir(target)));
  const args = ["update", target, "--merge"];
  const plan = JSON.parse((await check(project, ...args, "--diff", "--json")).stdout);
  assert.equal(plan.components[0].files.details[0].action, "merge");
  const applied = await check(clone, ...args, "--expect-plan", plan.planId, "--yes");
  assert.equal(applied.exitCode, 0, applied.stderr);
  assert.equal(await text(clone, target), local.replace("40", "48"));
  assert.equal(await text(clone, names[0]), originals[0]);
  assert.equal((await check(clone, "update", "--check", "--merge")).exitCode, 0);
}

try {
  await mkdir(join(cwd, "src"), { recursive: true });
  await mkdir(join(cwd, "r"));
  const config = {
    style: "new-york",
    rsc: true,
    tsx: true,
    tailwind: { config: "", css: "src/global.css", baseColor: "", cssVariables: true, prefix: "" },
    aliases: {
      components: "@/components",
      utils: "@/shared/cn",
      ui: "@/components/ui",
      lib: "@/lib",
      hooks: "@/hooks",
    },
  };
  // Run inside a package with its own local compiler preset and a Git root
  // shared with the workspace. The built-in batches below use direct paths.
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ private: true, workspaces: ["packages/*"] }),
  );
  const workspace = {
    ...config,
    aliases: Object.fromEntries(
      Object.entries(config.aliases).map(([key, value]) => [key, value.replace("@/", "@studio/")]),
    ),
  };
  await write("components.json", workspace);
  await write("tsconfig.json", { extends: "./tsconfig.base.json" });
  await write("tsconfig.base.json", {
    compilerOptions: { baseUrl: ".", paths: { "@studio/*": ["./src/*"] } },
  });
  await write("package.json", {
    name: "fixture",
    private: true,
    type: "module",
    dependencies: { tailwindcss: "^4.1.0" },
  });
  await write("src/global.css", '@import "tailwindcss";\n');
  await write("r/button.json", item(40, 2));
  // The public parser and installer serve as an independent implementation.
  const { getRegistryItems } = await import(
    pathToFileURL(join(shadcn, reference.exports["./registry"].default)).href
  );
  const [parsed] = await getRegistryItems([join(cwd, "r/button.json")], { config: workspace });
  assert.equal(parsed.files.length, 2);
  await run(process.execPath, [join(shadcn, reference.bin), "add", "./r/button.json", "--yes"]);
  assert.equal(await read(button), original.replace("@/lib/utils", "@studio/shared/cn"));
  // Point the same namespace at a local copy of the built registry.
  await write("components.json", { ...workspace, registries: { "@brand": "r/{name}.json" } });
  await git("init", "-q", root);
  await git("add", "--", ".");
  await git("commit", "-qm", "Install via shadcn");
  const originalCommit = await git("rev-parse", "HEAD");
  const customized = (await read(button)).replace("indigo", "green");
  await write(button, customized);
  await write("r/button.json", item(44, 3));
  const pkg = await read("package.json");
  const args = ["track", "@brand/button", "--from", originalCommit, "--portable", "--offline"];
  const proof = JSON.parse(await cli(...args, "--dry-run", "--json"));
  assert.equal(proof.status, "ready");
  assert.deepEqual(
    proof.components[0].files.map((file) => file.evidence),
    ["git", "git"],
  );
  await cli(...args, "--yes");
  assert.equal(await read(button), customized);
  // Confirm a teammate can verify and apply the same reviewed plan even
  // after the installer has removed all of its local cache entries.
  await cli("cache", "clean", "--yes");
  const sibling = join(root, "review");
  await cp(cwd, sibling, { recursive: true, filter: (file) => file !== join(cwd, ".git") });
  const update = ["update", "button", "--merge", "--offline"];
  const preview = [...update, "--diff", "--json"];
  const plan = JSON.parse(await cli(...preview));
  assert.match(plan.planId, /^[0-9a-f]{64}$/);
  assert.equal(plan.components[0].files.details[0].action, "merge");
  const other = await execa(process.execPath, [regpick, ...preview], {
    cwd: sibling,
    env: { REGPICK_CACHE_DIR: join(root, "empty"), CI: "1" },
  });
  assert.deepEqual(JSON.parse(other.stdout), plan);
  const approved = [...update, "--expect-plan", plan.planId, "--yes"];
  await write("r/button.json", item(48, 3));
  await assert.rejects(cli(...approved), /no longer matches --expect-plan/);
  assert.equal(await read(button), customized);
  assert.equal(await read(focus), "export const spacing = 2\n");
  await write("r/button.json", item(44, 3));
  await cli(...approved);
  assert.equal(await read(button), customized.replace("40", "44"));
  assert.equal(await read(focus), "export const spacing = 3\n");
  assert.equal(await read("package.json"), pkg);
  assert.equal(
    JSON.parse(await cli("update", "--merge", "--check", "--json", "--offline")).status,
    "up_to_date",
  );
  await checkBuiltIn(config, true, ["alpha", "bravo"]);
  await checkBuiltIn(config, false, ["alpha", "bravo"]);
  await checkBuiltIn(config, false, ["bravo", "alpha"]);
  // Exercise the author's build and the consumer review on the same CLI.
  const demo = fileURLToPath(new URL("../examples/ci/shadcn-build.mjs", import.meta.url));
  const result = await run(process.execPath, [demo, shadcn, dirname(dirname(regpick))]);
  console.log(result.stdout);
  console.log(
    "Verified shadcn " +
      reference.version +
      " install, declared cn, both RSC modes, reversed batches, inherited workspace aliases, Git adoption, portable review, stale plan rejection and merges after cloning.",
  );
} finally {
  await rm(root, { force: true, recursive: true });
}
