// Exercise the website downloads in a clean consumer, using each CLI that the
// site ships. Keep installs out of the documentation build and deployment.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { testTrack } from "./test-track.mjs";

const exec = promisify(execFile);
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const releases = join(dist, "releases");
const archives = (await readdir(releases)).filter((file) => file.endsWith(".tgz"));
assert.ok(archives.length, "Run the documentation build first.");

async function testArchive(archive, root) {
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
      join(releases, archive),
    ],
    { cwd, timeout: 120000 },
  );
  const cli = join(cwd, "node_modules/regpick/bin/regpick.js");
  const run = async (...args) =>
    (
      await exec(process.execPath, [cli, ...args, ...(args[0] === "remove" ? [] : ["--offline"])], {
        cwd,
        timeout: 30000,
        env: { ...process.env, REGPICK_CACHE_DIR: join(root, "cache"), CI: "1" },
      })
    ).stdout;
  const download = (name) => copyFile(join(dist, name), join(cwd, "demo.json"));
  const button = join(cwd, "src/components/ui/button.tsx");
  await download("demo.json");
  await run("add", "./demo.json", "button", "--save-base", "--yes");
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
      assert.equal(pending.components[0].files.details[0].action, plan.components[0].files.details[0].action);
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
  console.log("Verified merge, conflict and repeat check with " + archive);
  if (archive !== "regpick-0.34.0.tgz") {
    const expected = archive.slice("regpick-".length, -".tgz".length);
    const version = (await exec(process.execPath, [cli, "--version"], { cwd })).stdout.trim();
    assert.equal(version, expected);
    await testTrack({ cli, root, dist, version, shadcn: process.argv[2] });
  }
}

for (const archive of archives) {
  const root = await mkdtemp(join(tmpdir(), "regpick-demo-"));
  try {
    await testArchive(archive, root);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
