// Test the exact npm version documented by the site or a local candidate.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { testTrack } from "./test-track.mjs";

const exec = promisify(execFile);
const dist = fileURLToPath(new URL("../dist/", import.meta.url));

const { values, positionals } = parseArgs({
  options: { archive: { type: "string" } },
  allowPositionals: true,
});
const candidate = values.archive && resolve(values.archive);
const pin = await readFile(new URL("../src/data/release.ts", import.meta.url), "utf8");
const version = pin.match(/export const version = "(\d+\.\d+\.\d+)"/)?.[1];
assert.ok(version, "Expected an exact documented release version");

async function testArchive(root) {
  const cwd = join(root, "consumer");
  await mkdir(cwd);
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({
      name: "demo",
      private: true,
      dependencies: { react: "19.0.0" },
      devDependencies: { "@types/react": "19.0.0" },
    }),
  );
  await exec(
    process.execPath,
    [
      process.env.npm_execpath,
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      candidate || "regpick@" + version,
    ],
    { cwd, timeout: 120000 },
  );
  const cli = join(cwd, "node_modules/regpick/bin/regpick.js");
  const run = async (...args) =>
    (
      await exec(
        process.execPath,
        [
          cli,
          ...args,
          ...(["remove", "registry", "config"].includes(args[0]) ? [] : ["--offline"]),
        ],
        {
          cwd,
          timeout: 30000,
          env: { ...process.env, REGPICK_CACHE_DIR: join(root, "cache"), CI: "1" },
        },
      )
    ).stdout;
  const download = (name) => copyFile(join(dist, name), join(cwd, "demo.json"));
  const button = join(cwd, "src/components/ui/button.tsx");
  await download("demo.json");
  await run("registry", "add", "ui", "./demo.json", "--dry-run");
  assert.ok(!(await readdir(cwd)).includes("regpick.config.json"));
  await run("registry", "add", "ui", "./demo.json", "--yes");
  assert.match(await run("registry", "list"), /ui.*demo\.json/);
  assert.match(await run("list", "ui"), /button/);
  await run("config", "set", "install.overwritePolicy", "skip", "--yes");
  assert.match(await run("config", "get", "install.overwritePolicy"), /"skip"/);
  await run("config", "unset", "install.overwritePolicy", "--yes");
  await run("add", "ui", "button", "--save-base", "--yes");
  await run("registry", "remove", "ui", "--yes");
  console.log("Verified settings, alias preview, installation and alias removal.");
  const source = await readFile(button, "utf8");
  assert.match(source, /px-3 py-2/);
  assert.match(source, /minHeight: 40/);
  const removeAction = async () => {
    const plan = JSON.parse(await run("remove", "button", "--dry-run", "--json"));
    return plan.components[0].files[0].action;
  };
  assert.equal(await removeAction(), "delete");
  await rm(button);
  assert.equal(await removeAction(), "missing");
  const local = source.replace("px-3", "px-5");
  await writeFile(button, local);
  assert.equal(await removeAction(), "keep_modified");
  const check = () => run("update", "button", "--merge", "--check", "--json");
  assert.equal(JSON.parse(await check()).status, "up_to_date");
  const lock = join(cwd, "regpick.lock.json");
  const initial = await readFile(lock, "utf8");
  const preview = async (archiveName) => {
    await download(archiveName);
    const plan = JSON.parse(await run("update", "button", "--merge", "--diff", "--json"));
    assert.equal(plan.status, "updates_available");
    await assert.rejects(check(), (error) => {
      assert.equal(error.code, 1);
      const pending = JSON.parse(error.stdout);
      assert.equal(pending.status, "updates_available");
      assert.equal(
        pending.components[0].files.details[0].action,
        plan.components[0].files.details[0].action,
      );
      return true;
    });
    assert.equal(await readFile(button, "utf8"), local);
    assert.equal(await readFile(lock, "utf8"), initial);
    return plan.components[0].files.details[0];
  };
  const height = await preview("demo-height.json");
  assert.equal(height.action, "merge");
  assert.match(height.diff, /\+ +style=\{\{ minHeight: 44 \}\}/);
  const padding = await preview("demo-padding.json");
  assert.equal(padding.action, "conflict");
  assert.equal(padding.mergeIssue, "overlap");
  assert.match(padding.diff, /- +className="px-5 py-2"/);
  assert.match(padding.diff, /\+ +className="px-4 py-2"/);
  await download("demo-height.json");
  await run("update", "button", "--merge", "--yes");
  assert.equal(await readFile(button, "utf8"), local.replace("minHeight: 40", "minHeight: 44"));
  const result = JSON.parse(await run("update", "button", "--check", "--json"));
  assert.equal(result.reason, "no_updates");
  console.log("Verified merge, conflict and repeat check with " + (candidate || version));
  const expected = candidate ? basename(candidate).slice("regpick-".length, -4) : version;
  const installed = (await exec(process.execPath, [cli, "--version"], { cwd })).stdout.trim();
  assert.equal(installed, expected);
  await testCommandIndex(cli, cwd);
  if (candidate || version !== "0.78.0") await testManager(join(cwd, "manager"));
  await testSharedToken(cli, join(cwd, "shared"));
  await testLocalMerge({ root, cli });
  await testMigration({ root, cli });
  await testTrack({ cli, root, dist, version: installed, shadcn: positionals[0] });
}

async function testCommandIndex(cli, cwd) {
  const guide = await readFile(
    new URL("../src/content/docs/COMMANDS_STORIES.md", import.meta.url),
    "utf8",
  );
  const section = guide.split("## Command reference")[1].split("\n## ")[0];
  const names = [...section.matchAll(/^\| \[`([a-z]+)`\]/gm)].map((match) => match[1]);
  const { stdout } = await exec(process.execPath, [cli, "--help"], { cwd });
  // The start section uses full invocations, including the preview prefix.
  const commands = [...stdout.matchAll(/^  (?:regpick )?([a-z]+)\s+/gm)]
    .map((match) => match[1])
    .filter((name) => name !== "regpick");
  assert.ok(commands.includes("add") && commands.includes("preview"));
  assert.deepEqual(names.sort(), [...new Set(commands)].sort(), "Update the command reference");
}

async function testManager(cwd) {
  const guide = await readFile(
    new URL("../src/content/docs/CONFIGURATION_REFERENCE.md", import.meta.url),
    "utf8",
  );
  const section = guide.split("### Custom package managers")[1].split("\n### ")[0];
  const config = section.match(/```ts\r?\n([\s\S]*?)```/)?.[1];
  assert.ok(config, "Expected the custom manager example");
  await mkdir(cwd);
  await writeFile(join(cwd, "regpick.config.ts"), config);
  await writeFile(join(cwd, "registry.json"), JSON.stringify({
    items: [{
      name: "label",
      files: [{ path: "label.ts", content: "export const label = 1;" }],
      dependencies: ["clsx"],
      devDependencies: ["typescript"],
    }],
  }));
  // Load the installed API and plan both commands without installing anything.
  const { stdout } = await exec(process.execPath, ["--input-type=module", "-e", `
    import { openProject } from "regpick";
    const plan = await openProject({ cwd: process.cwd() }).plan({
      kind: "add", registry: "./registry.json", components: ["label"],
    });
    if (plan.status !== "ready") throw new Error(JSON.stringify(plan));
    console.log(JSON.stringify(plan.execution));
  `], { cwd });
  assert.deepEqual(JSON.parse(stdout), {
    kind: "install", manager: "team-npm",
    commands: [
      { command: "npm", args: ["install", "--ignore-scripts", "clsx"] },
      { command: "npm", args: ["install", "--ignore-scripts", "-D", "typescript"] },
    ],
  });
  assert.deepEqual((await readdir(cwd)).sort(), ["registry.json", "regpick.config.ts"]);
  console.log("Verified the custom manager example without executing package commands.");
}

async function testSharedToken(cli, cwd) {
  const guide = await readFile(
    new URL("../src/content/docs/CONFIGURATION_REFERENCE.md", import.meta.url),
    "utf8",
  );
  const section = guide
    .split("### Resource definitions")[1]
    .split("### Plugin contract reference")[0];
  const config = section.match(/```ts\r?\n([\s\S]*?)```/)?.[1];
  const catalog = section.match(/```json\r?\n([\s\S]*?)```/)?.[1];
  assert.ok(config && catalog, "Expected the resource definition and shared token example");
  const write = (name, value) => writeFile(join(cwd, name), value);
  const read = (name) => readFile(join(cwd, name), "utf8");
  const run = (...args) =>
    exec(process.execPath, [cli, ...args], {
      cwd,
      timeout: 30000,
      env: { ...process.env, CI: "1", REGPICK_CACHE_DIR: join(cwd, "cache") },
    });
  const check = async (value) => {
    assert.equal(JSON.parse(await read("tokens.json")).theme.radius, value);
    const css = await read("theme.css");
    if (value === undefined) assert.doesNotMatch(css, /--radius/);
    else assert.match(css, new RegExp("--radius:\\s*" + value + "px"));
  };
  await mkdir(cwd);
  await write("regpick.mjs", config);
  await write("tokens.json", '{"theme": {}}');
  await write("theme.css", ":root {}");
  await write("registry.json", catalog);
  const selection = ["add", "./registry.json", "button", "card"];
  await run("validate", "./registry.json");
  await run("preview", ...selection, "--diff");
  await check(undefined);
  await run(...selection, "--yes");
  await check(8);
  const next = JSON.parse(catalog);
  for (const item of next.items) item.resources[0].value = 12;
  await write("registry.json", JSON.stringify(next));
  await assert.rejects(run("update", "button", "--diff"), /Conflicting/);
  await run("update", "button", "card", "--diff", "--explain");
  await check(8);
  await run("update", "button", "card", "--yes");
  await run("remove", "card", "--yes");
  await run("preview", "remove", "button");
  await check(12);
  await run("remove", "button", "--yes");
  await check(undefined);
  console.log("Verified the command index and shared CSS and JSON example.");
}

async function testMigration({ root, cli }) {
  const guide = await readFile(
    new URL("../src/content/docs/production.md", import.meta.url),
    "utf8",
  );
  const section = guide.split("## Rehearse a lockfile migration")[1].split("\n## ")[0];
  const cwd = join(root, "migration");
  await mkdir(cwd);
  const read = (file) => readFile(join(cwd, file), "utf8");
  const docs = [...section.matchAll(/```json\r?\n([\s\S]*?)```/g)];
  const commands = [...section.matchAll(/^npx regpick (.+)$/gm)];
  assert.equal(docs.length, 2);
  assert.equal(commands.length, 5);
  await writeFile(join(cwd, "regpick.config.json"), docs[0][1]);
  await writeFile(join(cwd, "catalog.json"), docs[1][1]);
  await writeFile(join(cwd, "tokens.json"), section.match(/containing `([^`]+)`/)[1]);
  await writeFile(join(cwd, "regpick.lock.json"), section.match(/lock.json` containing `([^`]+)`/)[1]);
  const state = () => Promise.all(["regpick.lock.json", "tokens.json", "src/label.ts"].map(read));
  for (const [i, [, args]] of commands.entries()) {
    const before = i === 1 && (await state());
    await exec(process.execPath, [cli, ...args.trim().split(/\s+/)], {
      cwd,
      timeout: 30000,
      env: { ...process.env, CI: "1", REGPICK_CACHE_DIR: join(root, "migration-cache") },
    });
    const after = await state();
    if (before) assert.deepEqual(after, before);
    const [lock, tokens, source] = after;
    const { lockfileVersion, components } = JSON.parse(lock);
    const owners = [[], [], ["button", "card"], ["card"], []][i];
    assert.equal(lockfileVersion, !candidate && version === "0.78.0" && !owners.length ? 3 : 5);
    assert.deepEqual(Object.keys(components).sort(), [...owners, "label"].sort());
    for (const name of owners)
      assert.equal(components[name].jsonProperties[0].pointer, "/theme/radius");
    assert.deepEqual(JSON.parse(tokens), {
      theme: { density: "compact", ...(owners.length && { radius: 8 }) },
    });
    assert.equal(source, "export const label = 'Item';\n");
  }
  console.log("Verified the production guide migration from v3 and the final ownership records.");
}

// Use the guide's own snippets so edits to the example are exercised too.
async function testLocalMerge({ root, cli }) {
  const guide = await readFile(new URL("../src/content/docs/HOW_TO.md", import.meta.url), "utf8");
  const section = guide.split("## Try a local update")[1].split("\n## ")[0];
  const manifest = section.match(/```json\r?\n([\s\S]*?)```/)?.[1];
  const source = section.match(/```ts\r?\n([\s\S]*?)```/)?.[1];
  assert.ok(manifest && source, "Expected the local registry and label example");
  const cwd = join(root, "local");
  const upstream = join(cwd, "catalog/label.ts");
  const target = join(cwd, "src/label.ts");
  const run = (...args) =>
    exec(process.execPath, [cli, ...args, "--offline"], {
      cwd,
      timeout: 30000,
      env: { ...process.env, CI: "1", REGPICK_CACHE_DIR: join(root, "local-cache") },
    });
  await mkdir(join(cwd, "catalog"), { recursive: true });
  await writeFile(join(cwd, "catalog/registry.json"), manifest);
  await writeFile(upstream, source);
  await run("validate", "./catalog");
  await run("add", "./catalog", "label", "--diff");
  assert.ok(!(await readdir(cwd)).includes("src"));
  await run("add", "./catalog", "label", "--save-base", "--yes");
  const local = source.replace('"Item"', '"Task"');
  const trim = (text) => text.replace("+ value;", "+ value.trim();");
  assert.notEqual(local, source);
  assert.notEqual(trim(source), source);
  await writeFile(target, local);
  await writeFile(upstream, trim(source));
  const update = ["update", "label", "--merge"];
  const { stdout } = await run(...update, "--diff", "--json");
  assert.equal(JSON.parse(stdout).components[0].files.details[0].action, "merge");
  assert.equal(await readFile(target, "utf8"), local);
  await run(...update, "--yes");
  assert.equal(await readFile(target, "utf8"), trim(local));
  await run("update", "label", "--check");
  console.log("Verified the local label merge from HOW_TO.md.");
}

const root = await mkdtemp(join(tmpdir(), "regpick-demo-"));
try {
  await testArchive(root);
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
