import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { testRevisions } from "./test-revisions.mjs";

const exec = promisify(execFile);

// Use the two actual downloads in the walkthrough. Optionally install the
// original with the reference CLI when its directory is supplied in CI.
export async function testTrack({ cli, root, dist, version, shadcn }) {
  const cwd = join(root, "existing");
  const registry = "r/regpick-button.json";
  const name = "@demo/regpick-button";
  const button = "src/components/ui/regpick-button.tsx";
  const run = async (command, ...args) =>
    (
      await exec(command, args, {
        cwd,
        timeout: 30000,
        env: {
          ...process.env,
          CI: "1",
          REGPICK_CACHE_DIR: join(root, "tracking-cache"),
          REGISTRY_URL: "http://127.0.0.1:1/r",
          npm_config_offline: "true",
          npm_config_ignore_scripts: "true",
        },
      })
    ).stdout;
  const regpick = (...args) => run(process.execPath, cli, ...args);
  const git = (...args) =>
    run(
      "git",
      "-c",
      "user.name=Demo",
      "-c",
      "user.email=demo@example.invalid",
      "-c",
      "core.autocrlf=false",
      ...args,
    );
  const read = (file) => readFile(join(cwd, file), "utf8");
  const write = (file, content) =>
    writeFile(join(cwd, file), typeof content === "string" ? content : JSON.stringify(content));
  const download = (revision, file) =>
    copyFile(join(dist, "examples", revision, "regpick-button.json"), join(cwd, file));

  await mkdir(join(cwd, "r"), { recursive: true });
  await mkdir(join(cwd, "src/components/ui"), { recursive: true });
  const config = {
    style: "new-york",
    rsc: true,
    tsx: true,
    tailwind: { config: "", css: "src/global.css", baseColor: "", cssVariables: true, prefix: "" },
    aliases: {
      components: "@/components",
      ui: "@/components/ui",
      utils: "@/lib/utils",
      hooks: "@/hooks",
      lib: "@/lib",
    },
  };
  await write("components.json", config);
  await write("tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
  });
  await write("package.json", {
    name: "demo",
    private: true,
    dependencies: { react: "19.0.0", tailwindcss: "^4.1.0" },
  });
  await write("src/global.css", '@import "tailwindcss";\n');
  await download("original", registry);
  await regpick("validate", registry, "--format", "shadcn");
  const original = JSON.parse(await read(registry)).files[0].content;
  if (shadcn) {
    const pkg = JSON.parse(await readFile(resolve(shadcn, "package.json"), "utf8"));
    assert.equal(pkg.name, "shadcn");
    assert.equal(pkg.version, "4.24.1");
    await run(process.execPath, resolve(shadcn, pkg.bin), "add", "./" + registry, "--yes");
    assert.equal(await read(button), original);
  } else {
    await write(button, original);
  }
  await git("init", "-q");
  await git("add", "--", registry, button, "tsconfig.json", "components.json");
  await git("commit", "-qm", "Install button");
  const local = original.replace("px-3", "px-5");
  await write(button, local);
  await write("components.json", { ...config, registries: { "@demo": "./r/{name}.json" } });
  const track = ["track", name, "--from", "HEAD"];
  const proof = JSON.parse(await regpick(...track, "--dry-run", "--json"));
  assert.equal(proof.status, "ready");
  assert.equal(proof.components[0].files[0].evidence, "git");
  await regpick(...track, "--yes");
  assert.equal(await read(button), local);
  await download("height", "next.json");
  const previewCandidate = (file) =>
    regpick(
      "update",
      "--registry",
      "@demo",
      "--candidate",
      file,
      "--merge",
      "--check",
      "--json",
    ).then(
      () => assert.fail("Expected a pending update"),
      (error) => {
        assert.equal(error.code, 1);
        return JSON.parse(error.stdout);
      },
    );
  const candidate = await previewCandidate("./next.json");
  assert.equal(candidate.status, "updates_available");
  assert.equal(
    candidate.candidateId,
    createHash("sha256")
      .update(await read("next.json"))
      .digest("hex"),
  );
  assert.equal(candidate.components[0].files.details[0].action, "merge");
  assert.equal(candidate.planId, undefined);
  const lock = await read("regpick.lock.json");
  await mkdir(join(cwd, "sample-r"));
  await copyFile(join(dist, "examples/height/registry.json"), join(cwd, "sample-r/registry.json"));
  await download("height", "sample-r/regpick-button.json");
  const result = JSON.parse(await regpick("validate", "sample-r", "--format", "shadcn", "--json"));
  assert.equal(result.build.registry, "@demo");
  assert.equal(result.build.checked, 1);
  assert.deepEqual(result.build.blocked, []);
  await regpick("pack", "sample-r", "release.json", "--format", "shadcn");
  const digest = createHash("sha256")
    .update(await read("release.json"))
    .digest("hex");
  assert.equal(result.build.candidateId, digest);
  const packed = await previewCandidate("./release.json");
  assert.equal(packed.candidateId, digest);
  assert.equal(packed.planId, undefined);
  assert.deepEqual(packed.components, candidate.components);
  assert.deepEqual(candidate.externalDependencies, []);
  assert.deepEqual(packed.externalDependencies, []);
  await testRevisions({ cli, root });
  const guide = await readFile(
    new URL("../src/content/docs/production.md", import.meta.url),
    "utf8",
  );
  const command = guide.match(/^npx regpick (review .+)$/m)[1].trim();
  assert.ok(guide.includes("./node_modules/.bin/regpick " + command + " >"));
  const review = () => regpick(...command.split(/\s+/));
  const store = { project: "Store", owner: "Commerce", cwd: ".", registry: "@demo" };
  await write("projects.json", [store]);
  await assert.rejects(review(), (error) => {
    assert.equal(error.code, 2);
    const report = JSON.parse(error.stdout);
    assert.equal(report.candidate, digest);
    assert.equal(report.rows[0].decision, "blocked");
    assert.ok(report.rows[0].blockers.includes("bases"));
    assert.ok(report.rows[0].blockers.includes("types"));
    return true;
  });
  await write("projects.json", [store, { project: "Docs", owner: "UI", artifact: "absent.json" }]);
  await assert.rejects(review(), (error) => {
    assert.equal(error.code, 2);
    const partial = JSON.parse(error.stdout);
    assert.equal(partial.rows.find((row) => row.project === "Docs").decision, "incomplete");
    return true;
  });
  await write("projects.json", [store, store]);
  await assert.rejects(review(), { code: 1 });
  await mkdir(join(cwd, "current"));
  await write("current/catalog.json", {
    name: "label",
    files: [{ path: "label.ts", target: "label.ts", content: "export const a = 1\n" }],
  });
  await regpick(
    "add",
    "catalog.json",
    "label",
    "--cwd",
    "current",
    "--offline",
    "--portable",
    "--yes",
  );
  await copyFile(join(cwd, "current/catalog.json"), join(cwd, "current/release.json"));
  await write("current/projects.json", [{ ...store, registry: "catalog.json" }]);
  const reviewCurrent = () => regpick(...command.split(/\s+/), "--cwd", "current");
  await assert.rejects(reviewCurrent(), (error) => {
    assert.equal(error.code, 2);
    const [row] = JSON.parse(error.stdout).rows;
    assert.equal(row.status, "current");
    assert.deepEqual(row.blockers, ["bases"]);
    return true;
  });
  await git("add", "--", "current");
  await git("commit", "-qm", "Include portable originals");
  const current = JSON.parse(await reviewCurrent());
  assert.equal(current.rows[0].decision, "current");
  assert.equal(await read("regpick.lock.json"), lock);
  console.log(
    "Verified the downloadable build, packed digest and read-only review with " + version,
  );
  assert.equal(await read(button), local);
  await copyFile(join(cwd, "next.json"), join(cwd, registry));
  const update = ["update", name, "--merge"];
  const preview = await regpick(...update, "--diff");
  const id = preview.match(/Plan ID ([a-f0-9]{64})/)?.[1];
  assert.ok(id, preview);
  await regpick(...update, "--expect-plan", id, "--yes");
  assert.equal(await read(button), local.replace("minHeight: 40", "minHeight: 44"));
  await regpick("update", name, "--check");
  console.log(
    "Verified the Git tracking walkthrough and candidate using " +
      (shadcn ? "shadcn 4.24.1" : "the original download") +
      ".",
  );
}
