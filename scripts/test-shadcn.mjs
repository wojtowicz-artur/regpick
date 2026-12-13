// Optional interoperability test. Install the reference CLI outside this project
// so its engine requirements never become Regpick's minimum Node version.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execa } from "execa";

if (!process.argv[2]) throw new Error("Pass the installed shadcn package directory.");
const shadcn = resolve(process.argv[2]);
const reference = JSON.parse(await readFile(join(shadcn, "package.json"), "utf8"));
assert.equal(reference.name, "shadcn");
const regpick = resolve(process.argv[3] ?? ".", "bin/regpick.js");
const root = await mkdtemp(join(tmpdir(), "regpick-interoperability-"));
const cwd = join(root, "consumer");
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
  await write("components.json", config);
  await write("tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } },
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
  const [parsed] = await getRegistryItems([join(cwd, "r/button.json")], { config });
  assert.equal(parsed.files.length, 2);
  await run(process.execPath, [join(shadcn, reference.bin), "add", "./r/button.json", "--yes"]);
  assert.equal(await read(button), original.replace("@/lib/utils", "@/shared/cn"));
  // Point the same namespace at a local copy of the built registry.
  await write("components.json", { ...config, registries: { "@brand": "r/{name}.json" } });
  await git("init", "-q");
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
  console.log(
    "Verified shadcn " +
      reference.version +
      " install, Git adoption, portable review, stale plan rejection, two-file merge and clean repeat.",
  );
} finally {
  await rm(root, { force: true, recursive: true });
}
