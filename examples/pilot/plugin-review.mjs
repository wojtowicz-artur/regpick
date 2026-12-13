import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openProject } from "regpick";
import { openWriter } from "regpick/write";
import { comparePluginVersions, pluginId, summarizeProvenance } from "regpick/review";

const cli = fileURLToPath(new URL("../../bin/regpick.js", import.meta.url));
const fixture = new URL("../resource-plugin/", import.meta.url);
const approval = { project: true, packages: "deny" };

async function prepare(root, name) {
  const cwd = join(root, name);
  await cp(fixture, cwd, { recursive: true });
  const reader = openProject({ cwd, offline: true });
  const writer = openWriter({ cwd, offline: true });
  const initial = await reader.plan({
    kind: "add",
    registry: "./registry.json",
    components: ["button", "card"],
  });
  assert.equal(initial.status, "ready");
  assert.equal((await writer.apply(initial.ref, approval)).status, "applied");

  // Both consumers see the same token update.
  const path = join(cwd, "registry.json");
  const registry = JSON.parse(await readFile(path, "utf8"));
  for (const item of registry.items) item.resources[0].value = 12;
  await writeFile(path, JSON.stringify(registry));
  return { cwd, name, reader, writer };
}

const root = await mkdtemp(join(tmpdir(), "regpick-pilot-"));
try {
  const web = await prepare(root, "web");
  const admin = await prepare(root, "admin");
  const apps = [web, admin];
  const review = () =>
    Promise.all(apps.map(({ reader }) => reader.plan({ kind: "update" }, { explain: true })));
  const before = await review();
  assert.ok(before.every((p) => p.status === "ready"));
  assert.equal(comparePluginVersions(before.map((p) => summarizeProvenance(p.view))).ok, true);

  // Only admin upgrades the plugin, without changing its output.
  const plugin = join(admin.cwd, "radius.mjs");
  const source = await readFile(plugin, "utf8");
  await writeFile(plugin, source.replace('version: "1"', 'version: "2"'));
  for (const { name, cwd } of apps) {
    console.log("\n" + name);
    execFileSync(process.execPath, [cli, "update", "--offline", "--explain"], {
      cwd,
      stdio: "inherit",
    });
  }
  const after = await review();
  assert.ok(after.every((p) => p.status === "ready"));
  const reports = after.map((p) => summarizeProvenance(p.view));
  assert.doesNotMatch(JSON.stringify(reports), /acme|admin|web|button|card|theme|tokens|radius/);
  assert.deepEqual(comparePluginVersions(reports), {
    ok: false,
    incomplete: [],
    differentPluginIds: [pluginId("acme:radius")],
  });

  // Old approval still works in web. Admin needs a fresh review.
  assert.equal((await web.writer.apply(before[0].ref, approval)).status, "applied");
  assert.equal((await admin.writer.apply(before[1].ref, approval)).status, "stale");
  assert.equal((await admin.writer.apply(after[1].ref, approval)).status, "applied");
  assert.ok((await review()).every((p) => p.status === "unchanged"));
  console.log("Verified plugin drift, isolated approvals and both final project states.");
} finally {
  await rm(root, { recursive: true, force: true });
}
