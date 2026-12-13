// Build snapshots are identified by an immutable commit. Never edit the
// checkout's version, npm tags, Git refs or release artifacts.
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execa } from "execa";
import { inc } from "semver";

const output = resolve(process.argv[2] ?? "dist-preview");
const git = async (...args) => (await execa("git", args)).stdout;
const head = await git("rev-parse", "--verify", "HEAD");
const files = [
  "src",
  "bin",
  "scripts",
  "tsdown.config.ts",
  "tsconfig.json",
  "package.json",
  "package-lock.json",
  "README.md",
  "regpick.*.schema.json",
];
const check = async () => {
  const changes = await git("status", "--porcelain", "--untracked-files=normal", "--", ...files);
  if (changes || (await git("rev-parse", "--verify", "HEAD")) !== head)
    throw new Error("Commit the CLI sources and package metadata before packing a preview.");
};
await check();
await execa("npm", ["run", "build"], { stdio: "inherit" });
await check();
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const next = inc(pkg.version, "minor");
if (!next) throw new Error("Invalid package version.");
const version = next + "-preview.g" + head.slice(0, 12);
const temp = await mkdtemp(join(tmpdir(), "regpick-preview-"));
try {
  const stage = join(temp, "package");
  await mkdir(stage);
  for (const file of [...pkg.files, "README.md"])
    await cp(file, join(stage, file), { recursive: true });
  // No lifecycle hooks or publication from this private snapshot.
  const snapshot = { ...pkg, version, gitHead: head, private: true };
  delete snapshot.scripts;
  delete snapshot.devDependencies;
  delete snapshot.overrides;
  await writeFile(join(stage, "package.json"), JSON.stringify(snapshot, null, 2) + "\n");
  const { stdout } = await execa(
    "npm",
    ["pack", "--json", "--ignore-scripts", "--pack-destination", temp],
    { cwd: stage },
  );
  const [packed] = JSON.parse(stdout);
  const name = "regpick-" + version + ".tgz";
  if (packed.filename !== name || packed.version !== version)
    throw new Error("Unexpected preview metadata.");
  const archive = await readFile(join(temp, name));
  const digest = createHash("sha256").update(archive).digest("hex");
  await check();
  await mkdir(output, { recursive: true });
  // Never replace a previously distributed file for this revision.
  async function save(file, content) {
    try {
      await writeFile(join(output, file), content, { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST" || !content.equals(await readFile(join(output, file))))
        throw error;
    }
  }
  await save(name, archive);
  await save(name + ".sha256", Buffer.from(digest + "  " + name + "\n"));
  console.log("Created " + join(output, name) + "\nSHA-256 " + digest);
} finally {
  await rm(temp, { force: true, recursive: true, maxRetries: 3 });
}
