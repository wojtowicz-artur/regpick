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
  const [major, minor] = version.split(".").map(Number);
  if (major > 0 || minor >= 37) {
    const lock = await read("regpick.lock.json");
    await mkdir(join(cwd, "sample-r"));
    await copyFile(
      join(dist, "examples/height/registry.json"),
      join(cwd, "sample-r/registry.json"),
    );
    await download("height", "sample-r/regpick-button.json");
    const result = JSON.parse(
      await regpick("validate", "sample-r", "--format", "shadcn", "--json"),
    );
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
    if (major > 0 || minor >= 38) {
      assert.deepEqual(candidate.externalDependencies, []);
      assert.deepEqual(packed.externalDependencies, []);
      await testRevisions({ cli, root });
    }
    assert.equal(await read("regpick.lock.json"), lock);
    console.log(
      "Verified the downloadable build, packed digest and read-only review with " + version,
    );
  }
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
