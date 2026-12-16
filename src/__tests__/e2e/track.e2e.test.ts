import { Effect } from "effect";
import { guideTracking, discoverUI } from "@/trackGuide.js";
import { installationCandidates } from "@/execution/history.js";
import { ProjectLive } from "@/execution/projectLayer.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { createMockPrompt } from "../helpers/integration.js";
import { execa } from "execa";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { createRegpick } from "@/client.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
const button = "src/components/ui/button.tsx";
const focus = "src/components/ui/focus.ts";
const original =
  'import { cn } from "@/lib/utils"\n\nexport const tone = "indigo"\n\nexport const size = 40\n';
const installed = original.replace("@/lib/utils", "~/shared/cn");
const local = installed.replace("indigo", "green");
const border = "export const offset = 1\n";
const components = {
  style: "new-york",
  registries: { "@team": "r/{name}.json" },
  aliases: { components: "~/components", utils: "~/shared/cn" },
};
let cwd: string, root: string, cache: string;
const cli = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd, env: { REGPICK_CACHE_DIR: cache } });
const json = async (...args: string[]) => {
  const res = await execa(process.execPath, [bin, ...args, "--json"], {
    cwd,
    env: { REGPICK_CACHE_DIR: cache },
    reject: false,
  });
  return { code: res.exitCode, ...readResult(res.stdout) };
};
const write = (file: string, value: unknown) =>
  writeFile(path.join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (content = original, spacing = border) =>
  write("r/button.json", {
    name: "button",
    type: "registry:ui",
    dependencies: ["clsx"],
    files: [
      { path: "ui/button.tsx", type: "registry:ui", content },
      { path: "ui/focus.ts", type: "registry:ui", content: spacing },
    ],
  });
const git = async (...args: string[]) =>
  (
    await execa(
      "git",
      [
        "-c",
        "user.name=Regpick Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd },
    )
  ).stdout;
async function saveCommit() {
  await git("init", "-q", root);
  await git("add", "--", ".");
  await git("commit", "-qm", "install two files");
  return git("rev-parse", "HEAD");
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "regpick-track-"));
  cwd = path.join(root, "nested app");
  cache = path.join(root, "isolated-cache");
  await mkdir(path.join(cwd, "src/components/ui"), { recursive: true });
  await mkdir(path.join(cwd, "r"));
  await write("components.json", components);
  await write("tsconfig.json", { compilerOptions: { paths: { "~/*": ["./src/*"] } } });
  await write("package.json", { name: "consumer", private: true });
  await write("regpick.config.json", { install: { packageManager: "not-available" } });
  await write(".env", "LOCAL=value");
  await write("app.css", "body {}");
  await manifest();
  await write(button, installed);
  await write(focus, border);
  return () => rm(root, { recursive: true, force: true });
});

it("does not silently substitute live settings for a retired historical config", async () => {
  await write("regpick.json", await read("regpick.config.json"));
  await rm(path.join(cwd, "regpick.config.json"));
  await saveCommit();
  await rm(path.join(cwd, "regpick.json"));
  await expect(cli("track", "@team/button", "--from", "HEAD", "--yes")).rejects.toThrow(
    /Unsupported historical regpick.json/,
  );
  expect(await read(button)).toBe(installed);
  await expect(read(LOCKFILE_NAME)).rejects.toMatchObject({ code: "ENOENT" });
});

it("tracks transformed originals at the installation commit and updates both files without losing edits", async () => {
  const sha = await saveCommit();
  await write(button, local);
  await manifest(original.replace("40", "44"), border.replace("1", "2"));
  const args = ["track", "@team/button", "--from", "HEAD"];
  const status = await git("status", "--porcelain");
  const pkg = await read("package.json");
  const plan = await json(...args, "--dry-run");
  expect(plan).toMatchObject({
    code: 0,
    status: "ready",
    commit: sha,
    bases: "private",
    components: [
      {
        name: "@team/button",
        action: "track",
        dependencies: ["clsx"],
        files: [
          { path: button, evidence: "git", local: "modified" },
          { path: focus, evidence: "git", local: "unchanged" },
        ],
      },
    ],
  });
  expect(JSON.stringify(plan)).not.toContain("green");
  expect(await git("status", "--porcelain")).toEqual(status);
  expect(await readdir(root)).not.toContain("isolated-cache");
  const client = createRegpick({ cwd, offline: true });
  expect(
    await client.planTracking({ registry: "@team", components: ["button"], from: sha }),
  ).toMatchObject({ status: "ready", commit: sha });
  await cli(...args, "--yes");
  expect(await read(button)).toEqual(local);
  expect(await read(focus)).toEqual(border);
  expect(await read("package.json")).toEqual(pkg);
  expect(await read("app.css")).toBe("body {}");
  expect(await read(".env")).toBe("LOCAL=value");
  const recorded = await read(LOCKFILE_NAME);
  expect(JSON.parse(recorded).components["@team/button"]).toMatchObject({
    trackedFrom: sha,
    files: [
      { path: button, hash: computeHash(installed) },
      { path: focus, hash: computeHash(border) },
    ],
  });
  expect(recorded).not.toContain("green");
  await cli(...args, "--yes");
  expect(await read(LOCKFILE_NAME)).toBe(recorded);
  expect(await json("update", "button", "--merge", "--check")).toMatchObject({
    status: "updates_available",
    components: [{ files: { modified: 2, conflicts: 0 } }],
  });
  await cli("update", "button", "--merge", "--yes");
  expect(await read(button)).toEqual(local.replace("40", "44"));
  expect(await read(focus)).toEqual(border.replace("1", "2"));
  expect(await json("update", "--merge", "--check")).toMatchObject({
    code: 0,
    status: "up_to_date",
  });
}, 20000);

it("uses the historical alias when today's config moves utils", async () => {
  await saveCommit();
  await write("components.json", {
    ...components,
    aliases: { ...components.aliases, utils: "~/lib/cn" },
  });
  expect(await json("track", "@team/button", "--dry-run")).toMatchObject({
    status: "unverified",
    code: 1,
  });
  await cli("track", "@team/button", "--from", "HEAD", "--yes");
  expect(await read(button)).toEqual(installed);
  await cli("update", "button", "--yes");
  expect(await read(button)).toContain("~/lib/cn");
});

it("only accepts exact working copies without --from and records no package changes", async () => {
  const args = ["track", "@team/button"];
  await write(button, local);
  const mismatch = await json(...args, "--diff");
  expect(mismatch.status).toBe("unverified");
  expect(mismatch.components[0].files[0]).toMatchObject({
    evidence: "mismatch",
    diff: expect.stringContaining("green"),
  });
  await expect(cli(...args, "--yes")).rejects.toThrow(/Could not verify/);
  expect(await readdir(root)).not.toContain("isolated-cache");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  await write(button, installed);
  await cli(...args, "--yes");
  expect(await json(...args, "--dry-run")).toMatchObject({ status: "already_tracked" });
  expect(await readdir(cwd)).not.toContain("node_modules");
});

it("rejects a partial proof or a missing current file and never adopts modified Git blobs", async () => {
  await write(button, local);
  await rm(path.join(cwd, focus));
  await saveCommit();
  await write(focus, border);
  const args = ["track", "@team/button", "--from", "HEAD"];
  expect(await json(...args, "--dry-run")).toMatchObject({
    status: "unverified",
    code: 1,
    components: [
      { action: "blocked", files: [{ evidence: "mismatch" }, { evidence: "not_in_commit" }] },
    ],
  });
  await rm(path.join(cwd, button));
  expect((await json(...args, "--dry-run")).components[0].files[0].evidence).toBe("missing");
  await expect(cli(...args, "--yes")).rejects.toThrow(/Could not verify/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("does not recover a pending operation, run install scripts or accept unsafe arguments", async () => {
  await write(JOURNAL_NAME, "incomplete");
  expect((await json("track", "@team/button", "--dry-run")).status).toBe("ready");
  await expect(cli("track", "@team/button", "--yes")).rejects.toThrow(/pending operation/);
  expect(await read(JOURNAL_NAME)).toBe("incomplete");
  await expect(cli("track", "@team/button", "--from=--help", "--dry-run")).rejects.toThrow(
    /installation commit/,
  );
  await expect(cli("track", "@team/button", "--overwrite")).rejects.toThrow(/Unsupported option/);
  await expect(cli("track", "@team/button")).rejects.toThrow(/--yes/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("supports a native manifest and rejects a different owner of the same paths", async () => {
  await write("local.json", {
    items: [{ name: "button", files: [{ path: button, target: button, content: installed }] }],
  });
  await cli("track", "local.json", "button", "--yes");
  const recorded = await read(LOCKFILE_NAME);
  await expect(cli("track", "@team/button", "--yes")).rejects.toThrow(
    /owned|owner|tracked|multiple/i,
  );
  expect(await read(LOCKFILE_NAME)).toBe(recorded);
});

const directive = '"use client"\n\n';
const external = original.replace("@/lib/utils", "cn");

async function shadcn(rsc: boolean) {
  await write("components.json", {
    ...components,
    registries: { "@shadcn": "r/{name}.json" },
    rsc,
  });
  await write("package.json", { private: true, dependencies: { cn: "0.5.2" } });
  await write("r/button.json", {
    name: "button",
    type: "registry:ui",
    dependencies: ["cn"],
    files: [
      { path: "ui/button.tsx", type: "registry:ui", content: directive + external },
      { path: "ui/focus.ts", type: "registry:ui", content: directive + border },
    ],
  });
  await write(button, directive + external);
  await write(focus, rsc ? directive + border : border);
}

it("only accepts the retained directive from an exact Git original and replays it per file", async () => {
  await shadcn(false);
  const args = ["track", "@shadcn/button", "--portable", "--offline"];
  const dry = await json(...args, "--dry-run");
  expect(dry).toMatchObject({
    code: 1,
    status: "unverified",
    components: [
      {
        blockReason: "unverified_files",
        files: [
          { evidence: "mismatch", needsInstallationCommit: true },
          { evidence: "working_tree" },
        ],
      },
    ],
  });
  await expect(cli(...args, "--yes")).rejects.toThrow(/--from/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  const sha = await saveCommit();
  const custom = directive + external.replace("indigo", "green");
  await write(button, custom);
  const plan = await json(...args, "--from", "HEAD", "--dry-run");
  expect(plan).toMatchObject({
    status: "ready",
    components: [
      {
        files: [
          {
            evidence: "git",
            local: "modified",
            shadcnTransform: { useClient: "keep" },
          },
          { evidence: "git", local: "unchanged" },
        ],
      },
    ],
  });
  await cli(...args, "--from", "HEAD", "--yes");
  expect(await read(button)).toBe(custom);
  const reviewedBytes = await read(LOCKFILE_NAME);
  const lock = JSON.parse(reviewedBytes);
  expect(lock.lockfileVersion).toBe(5);
  const record = lock.components["@shadcn/button"];
  expect(record.trackedFrom).toBe(sha);
  expect(record.files[0].shadcnTransform).toEqual({ useClient: "keep" });
  expect(record.files[1].shadcnTransform).toBeUndefined();
  expect(await read(".regpick/bases/" + record.files[0].hash)).toBe(directive + external);
  expect(await json("update", "--merge", "--check")).toMatchObject({
    code: 0,
    reason: "no_updates",
  });

  const next = JSON.parse(await read("r/button.json"));
  next.files.reverse();
  next.files[0].content = directive + border.replace("1", "3");
  next.files[1].content = directive + external.replace("40", "48");
  await write("r/button.json", next);
  const update = ["update", "@shadcn/button", "--merge", "--offline"];
  const reviewed = await json(...update, "--diff");
  expect(reviewed.planId).toMatch(/^[a-f0-9]{64}$/);
  // Removing the recorded directive invalidates the approval.
  delete record.files[0].shadcnTransform;
  await write(LOCKFILE_NAME, lock);
  await expect(cli(...update, "--expect-plan", reviewed.planId, "--yes")).rejects.toThrow(
    /no longer matches/,
  );
  await write(LOCKFILE_NAME, reviewedBytes);
  await cli(...update, "--expect-plan", reviewed.planId, "--yes");
  expect(await read(button)).toBe(custom.replace("40", "48"));
  expect(await read(focus)).toBe(border.replace("1", "3"));
  expect(await json(...update, "--check")).toMatchObject({ code: 0, reason: "no_updates" });
}, 20000);

it("rejects manual import changes and non-matching historical directives", async () => {
  await shadcn(true);
  const args = ["track", "@shadcn/button", "--dry-run"];
  expect(await json(...args)).toMatchObject({ status: "ready" });
  await write(button, directive + installed);
  expect(await json(...args)).toMatchObject({ status: "unverified" });
  await shadcn(false);
  await write(button, directive + external + "// changed\n");
  await saveCommit();
  await write(button, external);
  expect(await json(...args, "--from", "HEAD")).toMatchObject({
    status: "unverified",
    components: [{ files: [{ evidence: "mismatch", local: "unchanged" }, { evidence: "git" }] }],
  });
});

it("reports actual private and missing bases without turning an existing track into an update", async () => {
  const args = ["track", "@team/button"];
  await cli(...args, "--yes");
  const lock = await read(LOCKFILE_NAME);
  const requested = [...args, "--portable", "--dry-run"];
  expect(await json(...requested)).toMatchObject({
    status: "already_tracked",
    bases: "portable",
    components: [{ existingBases: { storage: "private", verified: 2, total: 2, unreadable: 0 } }],
  });
  const output = (await cli(...requested)).stdout;
  expect(output).toContain("Existing private bases");
  expect(output).toContain("regpick update @team/button --portable --diff");
  expect(output).not.toContain("Track saves");
  await cli("cache", "clean", "--yes");
  expect((await json(...requested)).components[0].existingBases.verified).toBe(0);
  await cli(...args, "--portable", "--yes");
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await readdir(cwd)).not.toContain(".regpick");
  await cli("update", "@team/button", "--portable", "--offline", "--yes");
  expect((await json(...args, "--dry-run")).components[0].existingBases).toMatchObject({
    storage: "portable",
    verified: 2,
    total: 2,
  });
}, 15000);

it("reports missing and corrupt portable originals without attempting to replace them", async () => {
  const args = ["track", "@team/button"];
  await cli(...args, "--portable", "--yes");
  const bases = JSON.parse(await read(LOCKFILE_NAME)).components["@team/button"].files;
  const preview = [...args, "--dry-run"];
  expect((await json(...preview)).components[0].existingBases).toEqual({
    storage: "portable",
    verified: 2,
    total: 2,
    unreadable: 0,
  });
  await rm(path.join(cwd, ".regpick/bases", bases[0].hash));
  await write(".regpick/bases/" + bases[1].hash, "bad");
  expect((await json(...preview)).components[0].existingBases).toEqual({
    storage: "portable",
    verified: 0,
    total: 2,
    unreadable: 1,
  });
  expect((await json("doctor")).code).toBe(1);
  expect(await read(".regpick/bases/" + bases[1].hash)).toBe("bad");
});

it("does not speculate on transforms or run plugins twice to find a matching directive", async () => {
  await shadcn(false);
  await saveCommit();
  await rm(path.join(cwd, "regpick.config.json"));
  await write(
    "regpick.config.mjs",
    `
    const seen = new Set()
    export default { plugins: [{
      type: "file-transform", apiVersion: 1, version: "1", name: "once", transform({content, path: file}) {
        if (seen.has(file)) throw Error("Duplicate invocation")
        seen.add(file)
        return content
      }
    }] }
  `,
  );
  const result = await json("track", "@shadcn/button", "--from", "HEAD", "--dry-run");
  expect(result).toMatchObject({
    status: "unverified",
    components: [{ files: [{ evidence: "mismatch" }, { evidence: "git" }] }],
  });
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("previews per-file private bases without saving new records or claiming portability", async () => {
  const args = ["track", "@team/button", "--bases", "--yes"];
  await write("package.json", { dependencies: { clsx: "2.1.1" } });
  expect(await json(...args)).toMatchObject({ code: 0, status: "ready" });
  await expect(read(LOCKFILE_NAME)).rejects.toMatchObject({ code: "ENOENT" });
  await cli("track", "@team/button", "--yes");
  const originalLock = await read(LOCKFILE_NAME);
  const files = [
    { path: button, status: "verified" },
    { path: focus, status: "verified" },
  ];
  expect((await json(...args, "--portable")).components[0].existingBases).toEqual({
    storage: "private",
    total: 2,
    verified: 2,
    unreadable: 0,
    files,
  });
  const result = await json("doctor", "--bases");
  expect(result).toMatchObject({
    code: 0,
    status: "ok",
    mergeBases: {
      ready: false,
      total: 2,
      verified: 2,
      portable: 0,
      committed: 0,
      commit: null,
      lockfile: "unavailable",
    },
    components: [{ mergeBases: { storage: "private", files } }],
  });
  expect(JSON.stringify(result)).not.toContain(cache);
  expect((await cli("doctor", "--bases")).stdout).toContain("update --portable --diff");
  await cli("cache", "clean", "--yes");
  const missing = await json("doctor", "--bases");
  expect(missing.mergeBases.verified).toBe(0);
  expect(missing.components[0].mergeBases.files[0].status).toBe("missing");
  expect(await read(LOCKFILE_NAME)).toBe(originalLock);
  await expect(read(".regpick/bases/" + computeHash(installed))).rejects.toMatchObject({
    code: "ENOENT",
  });
}, 20000);

it("verifies the exact portable originals and lockfile in HEAD, including in a fresh clone", async () => {
  await write("package.json", { dependencies: { clsx: "2.1.1" } });
  await saveCommit();
  await cli("track", "@team/button", "--portable", "--yes");
  const inspect = () => json("doctor", "--bases");
  const ordinary = await json("doctor");
  expect(ordinary).not.toHaveProperty("mergeBases");
  expect(ordinary.components[0]).not.toHaveProperty("mergeBases");
  expect((await inspect()).mergeBases).toMatchObject({
    ready: false,
    total: 2,
    verified: 2,
    portable: 2,
    committed: 0,
    lockfile: "missing",
  });
  await git("add", "--", LOCKFILE_NAME, ".regpick/bases");
  expect((await inspect()).mergeBases.ready).toBe(false);
  await git("commit", "-qm", "share originals");
  const commit = await git("rev-parse", "HEAD");
  const { code, ...view } = await inspect();
  expect(code).toBe(0);
  expect(view.mergeBases).toEqual({
    ready: true,
    commit,
    lockfile: "matches",
    total: 2,
    verified: 2,
    portable: 2,
    committed: 2,
    skipped: 0,
  });
  expect(view.components[0].mergeBases.files).toEqual([
    { path: button, status: "verified", head: "matches" },
    { path: focus, status: "verified", head: "matches" },
  ]);
  const sdk = createRegpick({ cwd, offline: true });
  expect(await sdk.doctor({ bases: true })).toEqual(view);
  expect(await sdk.doctor({ bases: false })).not.toHaveProperty("mergeBases");
  expect(
    await sdk.planTracking({ registry: "@team", components: ["button"], bases: true }),
  ).toMatchObject({
    components: [
      {
        existingBases: {
          files: [
            { path: button, status: "verified" },
            { path: focus, status: "verified" },
          ],
        },
      },
    ],
  });
  const clone = path.join(root, "clone");
  await git("clone", "-q", "--no-local", root, clone);
  const other = createRegpick({ cwd: path.join(clone, "nested app"), offline: true });
  expect(await other.doctor({ bases: true })).toMatchObject({ mergeBases: view.mergeBases });
  const lock = await read(LOCKFILE_NAME);
  await write(LOCKFILE_NAME, lock + "\n");
  expect((await inspect()).mergeBases).toMatchObject({ ready: false, lockfile: "different" });
  await write(LOCKFILE_NAME, lock);
  const base = ".regpick/bases/" + computeHash(installed);
  await write(base, "tampered");
  const bad = await inspect();
  expect(bad).toMatchObject({ code: 1, mergeBases: { ready: false, verified: 1, committed: 2 } });
  expect(bad.components[0].mergeBases.files[0]).toMatchObject({
    status: "unreadable",
    head: "matches",
  });
  await git("add", "--", base);
  await git("commit", "-qm", "wrong original");
  await write(base, installed);
  const before = await git("status", "--porcelain");
  const different = await inspect();
  expect(different.mergeBases).toMatchObject({ ready: false, portable: 2, committed: 1 });
  expect(different.components[0].mergeBases.files[0].head).toBe("different");
  expect(await git("status", "--porcelain")).toEqual(before);
  expect(await read(base)).toBe(installed);
}, 30000);

it("never marks an empty, skipped or unverifiable set of originals as ready", async () => {
  const inspect = () => json("doctor", "--bases");
  expect((await inspect()).mergeBases).toMatchObject({ total: 0, ready: false });
  await write("package.json", { dependencies: { clsx: "2.1.1" } });
  await cli("track", "@team/button", "--yes", "--portable");
  const lock = JSON.parse(await read(LOCKFILE_NAME));
  const item = lock.components["@team/button"];
  item.skippedPaths = ["src/old.ts"];
  await write(LOCKFILE_NAME, lock);
  await saveCommit();
  expect((await inspect()).mergeBases).toMatchObject({
    ready: false,
    skipped: 1,
    committed: 2,
    lockfile: "matches",
  });
  delete item.skippedPaths;
  delete item.files[0].hash;
  await write(LOCKFILE_NAME, lock);
  await git("add", LOCKFILE_NAME);
  await git("commit", "-qm", "legacy lock");
  const legacy = await inspect();
  expect(legacy).toMatchObject({
    code: 1,
    mergeBases: { ready: false, verified: 1, lockfile: "matches" },
  });
  expect(legacy.components[0].mergeBases.files[0].status).toBe("unknown_hash");
}, 15000);

it("discovers only direct TypeScript candidates under the configured UI alias", async () => {
  await write("components.json", {
    ...components,
    aliases: { ...components.aliases, ui: "~/design" },
  });
  await write("tsconfig.base.json", await read("tsconfig.json"));
  await write("tsconfig.json", { extends: "./tsconfig.base.json" });
  await mkdir(path.join(cwd, "src/design/nested"), { recursive: true });
  for (const name of [
    "button.tsx",
    "button.ts",
    "card.tsx",
    "types.d.ts",
    "button.css",
    "nested/icon.ts",
    "-bad.ts",
  ])
    await write("src/design/" + name, "");
  expect(await Effect.runPromise(discoverUI(cwd).pipe(Effect.provide(ProjectLive)))).toEqual({
    directory: "src/design",
    names: ["button", "card"],
    scopes: ["@shadcn", "@team"],
  });
});

const guide = (prompt: ReturnType<typeof createMockPrompt>) =>
  Effect.runPromise(
    guideTracking(["preview", "track", "--cwd", cwd, "--", "@team/button"]).pipe(
      Effect.provideService(PromptPort, prompt),
      Effect.provide(ProjectLive),
    ),
  );

it("offers the adding commit before later edits and verifies it without writing", async () => {
  const sha = await saveCommit();
  await write(button, local);
  await git("add", "--", button);
  await git("commit", "-qm", "local edit");
  const latest = await git("rev-parse", "HEAD");
  expect((await installationCandidates(cwd, [button])).map((row) => row.value)).toEqual([
    sha,
    latest,
  ]);
  const prompt = createMockPrompt();
  prompt.select
    .mockImplementationOnce(({ options }) => {
      expect(options.map((o) => o.value)).toContain(sha);
      return Effect.succeed(latest);
    })
    .mockReturnValueOnce(Effect.succeed(sha))
    .mockReturnValueOnce(Effect.succeed("portable"));
  expect(await guide(prompt)).toMatchObject({
    command: "track",
    flags: { portable: true, from: sha, dryRun: false },
  });
  expect(await read(button)).toBe(local);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  expect(await readdir(cwd)).not.toContain(".regpick");
});

it("leaves a verified preview untouched when the user stops", async () => {
  const prompt = createMockPrompt();
  prompt.select.mockReturnValueOnce(Effect.succeed("stop"));
  expect(await guide(prompt)).toBeUndefined();
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("does not assume a local edit is an original when Git is unavailable", async () => {
  await write(button, local);
  const prompt = createMockPrompt();
  prompt.select.mockImplementationOnce(({ options }) => {
    expect(options.map((o) => o.value)).toEqual(["stop", "manual"]);
    return Effect.succeed("stop");
  });
  expect(await guide(prompt)).toBeUndefined();
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("requires explicit track arguments for automation", async () => {
  await expect(cli("track")).rejects.toThrow(/Expected track/);
  expect((await json("track")).code).toBe(1);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});
