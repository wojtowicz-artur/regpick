import { Effect } from "effect";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { createProjectCache } from "@/execution/cache.js";
import { commandProgram } from "@/bootstrap.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME, type RegpickLockfile } from "@/domain/models/state.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { createMockPrompt } from "./helpers/integration.js";

let cwd: string;
let prompt: ReturnType<typeof createMockPrompt>;
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const state = async (): Promise<RegpickLockfile> => JSON.parse(await read(LOCKFILE_NAME));
const item = (
  name: string,
  files: Record<string, string>,
  registryDependencies: string[] = [],
) => ({
  name,
  registryDependencies,
  files: Object.entries(files).map(([target, content]) => ({ path: target, target, content })),
});
const manifest = (...items: (ReturnType<typeof item> & { dependencies?: string[] })[]) =>
  write("registry.json", JSON.stringify({ items }));
const run = (...args: string[]) =>
  Effect.runPromise(
    commandProgram(parseCliArgs([...args, "--cwd", cwd])!).pipe(
      Effect.provideService(PromptPort, prompt),
      Effect.provide(createNodeFileSystemLive()),
    ),
  );

beforeEach(async () => {
  prompt = createMockPrompt();
  // Never default to "Show diff" in a test. It returns to the same menu.
  prompt.select.mockReturnValue(Effect.succeed("abort"));
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-conflicts-"));
  await manifest(
    item("card", { "card.ts": "base", "label.ts": "base" }),
    item("other", { "other.ts": "base" }),
  );
  await run("add", "registry.json", "--all", "--yes");
  await write("card.ts", "my card");
  await manifest(
    item("card", { "card.ts": "remote", "label.ts": "remote" }),
    item("other", { "other.ts": "remote" }),
  );
  return () => rm(cwd, { force: true, recursive: true });
});

it("shows a diff, keeps edits against the new base and accepts another registry file", async () => {
  await write("label.ts", "my label");
  prompt.select
    .mockReturnValueOnce(Effect.succeed("diff"))
    .mockReturnValueOnce(Effect.succeed("local"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  await run("update", "card");
  expect(prompt.log).toHaveBeenCalledWith(expect.stringMatching(/-my card[\s\S]*\+remote/));
  expect(prompt.select).toHaveBeenCalledTimes(3);
  expect(await read("card.ts")).toBe("my card");
  expect(await read("label.ts")).toBe("remote");
  expect((await state()).components.card.files[0].hash).toBe(computeHash("remote"));
  expect(await run("status")).toMatchObject({
    components: [{ files: [{ status: "modified" }, { status: "clean" }] }, { name: "other" }],
  });
  expect(await run("update", "card", "--check")).toMatchObject({ status: "up_to_date" });
  await manifest(item("card", { "card.ts": "third", "label.ts": "remote" }));
  await expect(run("update", "card", "--yes")).rejects.toThrow(/conflict.*card.ts/);
});

it("never claims a new path when the local copy wins", async () => {
  await write("new.ts", "unmanaged");
  const next = (value: string) =>
    manifest(item("card", { "card.ts": "base", "label.ts": "new", "new.ts": value }));
  await next("remote");
  prompt.select.mockReturnValueOnce(Effect.succeed("local"));
  await run("update", "card");
  const record = (await state()).components.card;
  expect(record.files.map((file) => file.path)).toEqual(["card.ts", "label.ts"]);
  expect(record.skippedPaths).toEqual(["new.ts"]);
  await next("changed");
  await run("update", "card", "--yes", "--overwrite");
  expect(await read("new.ts")).toBe("unmanaged");
});

it.each(["local", "registry"])("handles a local deletion with choice %s", async (choice) => {
  await rm(path.join(cwd, "card.ts"));
  prompt.select
    .mockReturnValueOnce(Effect.succeed("diff"))
    .mockReturnValueOnce(Effect.succeed(choice));
  await run("update", "card");
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("/dev/null"));
  if (choice === "local") await expect(read("card.ts")).rejects.toMatchObject({ code: "ENOENT" });
  else expect(await read("card.ts")).toBe("remote");
  expect(await read("label.ts")).toBe("remote");
});

it("skips a root and its now unused dependencies before planning package installs", async () => {
  await manifest(
    item("card", { "card.ts": "changed" }, ["orphan", "shared"]),
    { ...item("orphan", { "orphan.ts": "unused" }), dependencies: ["react@1"] },
    item("shared", { "shared.ts": "shared" }),
    item("other", { "other.ts": "new" }, ["shared"]),
  );
  const before = await state();
  prompt.select.mockReturnValueOnce(Effect.succeed("skip"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  try {
    await run("update", "card", "other", "--save-base");
    const cache = createProjectCache(cwd);
    expect(await cache.read("base", computeHash("new"))).toBe("new");
    expect(await cache.read("base", computeHash("shared"))).toBe("shared");
    expect(await cache.read("base", computeHash("unused"))).toBeUndefined();
    expect(await cache.read("base", computeHash("changed"))).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
  expect((await state()).components.card).toEqual(before.components.card);
  expect(await read("card.ts")).toBe("my card");
  expect(await read("other.ts")).toBe("new");
  expect(await read("shared.ts")).toBe("shared");
  expect(await readdir(cwd)).not.toContain("orphan.ts");
  expect(prompt.confirmDependencyInstall).not.toHaveBeenCalled();
});

it("skips transitive consumers of a skipped dependency and keeps unrelated updates", async () => {
  await manifest(
    item("card", { "card.ts": "base" }, ["middle"]),
    item("middle", { "middle.ts": "new" }, ["leaf"]),
    item("leaf", { "leaf.ts": "incoming" }),
    item("other", { "other.ts": "new" }),
  );
  await write("leaf.ts", "mine");
  const before = await state();
  prompt.select.mockReturnValueOnce(Effect.succeed("skip"));
  await run("update", "card", "other");
  expect((await state()).components.card).toEqual(before.components.card);
  expect(await read("other.ts")).toBe("new");
  expect(await read("leaf.ts")).toBe("mine");
  expect(await readdir(cwd)).not.toContain("middle.ts");
  expect(prompt.warn).toHaveBeenCalledWith(expect.stringMatching(/Skipped.*leaf.*middle.*card/));
});

it("discards earlier approvals on abort, before creating the journal", async () => {
  const before = await read(LOCKFILE_NAME);
  await write("label.ts", "custom");
  prompt.select
    .mockReturnValueOnce(Effect.succeed("registry"))
    .mockReturnValueOnce(Effect.succeed("abort"));
  await expect(run("update")).rejects.toThrow(/Update cancelled/);
  expect(prompt.multiselect).toHaveBeenCalledOnce();
  expect(await read("card.ts")).toBe("my card");
  expect(await read("label.ts")).toBe("custom");
  expect(await read("other.ts")).toBe("base");
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect((await readdir(cwd)).filter((name) => name.startsWith(".regpick-"))).toEqual([]);
});

it.each(["diff", "registry", "local"])("detects an edit during the %s decision", async (choice) => {
  const before = await read(LOCKFILE_NAME);
  prompt.select.mockReturnValueOnce(
    Effect.promise(async () => {
      await write("card.ts", "concurrent edit");
      return choice;
    }),
  );
  await expect(run("update", "card")).rejects.toThrow(/Target changed while planning/);
  expect(await read("card.ts")).toBe("concurrent edit");
  expect(await read("label.ts")).toBe("base");
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect(prompt.log).not.toHaveBeenCalled();
});

it("never prompts or overwrites in batch mode, in previews or with redirected input", async () => {
  const before = await read(LOCKFILE_NAME);
  for (const flag of ["--yes", "--all"]) {
    await expect(run("update", flag)).rejects.toThrow(/conflict.*card.ts/);
  }
  expect(await run("update", "card", "--check", "--json")).toMatchObject({
    components: [{ files: { conflicts: 1 } }],
  });
  prompt = { ...prompt, interactive: false };
  await expect(run("update", "card")).rejects.toThrow(/conflict.*card.ts/);
  await expect(run("update")).rejects.toThrow(/non-interactive/);
  expect(prompt.multiselect).not.toHaveBeenCalled();
  expect(prompt.select).not.toHaveBeenCalled();
  expect(await read("card.ts")).toBe("my card");
  expect(await read(LOCKFILE_NAME)).toBe(before);
});

it("reviews selected diffs across components and keeps the remaining choice individual", async () => {
  await write("label.ts", "my label");
  await write("other.ts", "my other");
  prompt.multiselect.mockImplementationOnce(({ options }) =>
    Effect.succeed(options.filter((o) => !o.label.includes("label.ts")).map((o) => o.value)),
  );
  prompt.select
    .mockReturnValueOnce(Effect.succeed("group"))
    .mockReturnValueOnce(Effect.succeed("diff"))
    .mockReturnValueOnce(Effect.succeed("local"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  await run("update", "card", "other");
  expect(prompt.log).toHaveBeenCalledTimes(2);
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("-my other"));
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("-my card"));
  expect(await read("label.ts")).toBe("remote");
  expect(await read("card.ts")).toBe("my card");
  expect(await read("other.ts")).toBe("my other");
  expect((await state()).components.card.files[0].hash).toBe(computeHash("remote"));
});

it("requires explicit consent before accepting a group of incoming files", async () => {
  await write("label.ts", "my label");
  prompt.select
    .mockReturnValueOnce(Effect.succeed("group"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  await run("update", "card");
  expect(prompt.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ initialValue: false, message: expect.stringContaining("(2)") }),
  );
  expect(await read("label.ts")).toBe("remote");
  expect(await read("card.ts")).toBe("remote");
});

it.each(["back", "decline", "empty", "abort"])(
  "leaves no group decisions after %s",
  async (mode) => {
    await write("label.ts", "my label");
    const before = await read(LOCKFILE_NAME);
    prompt.select.mockReturnValueOnce(Effect.succeed("group"));
    if (mode === "empty") prompt.multiselect.mockReturnValueOnce(Effect.succeed([]));
    else prompt.select.mockReturnValueOnce(Effect.succeed(mode === "decline" ? "registry" : mode));
    prompt.confirm.mockReturnValueOnce(Effect.succeed(false));
    await expect(run("update", "card")).rejects.toThrow(/Update cancelled/);
    expect(prompt.select).toHaveBeenCalledTimes(mode === "empty" || mode === "abort" ? 2 : 3);
    expect(await read("label.ts")).toBe("my label");
    expect(await read("card.ts")).toBe("my card");
    expect(await read(LOCKFILE_NAME)).toBe(before);
  },
);

it("rejects a stale group after an edit during confirmation", async () => {
  await write("label.ts", "my label");
  const before = await read(LOCKFILE_NAME);
  prompt.select
    .mockReturnValueOnce(Effect.succeed("group"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  prompt.confirm.mockReturnValueOnce(
    Effect.promise(async () => {
      await write("card.ts", "concurrent");
      return true;
    }),
  );
  await expect(run("update", "card")).rejects.toThrow(/Target changed while planning/);
  expect(await read("card.ts")).toBe("concurrent");
  expect(await read("label.ts")).toBe("my label");
  expect(await read(LOCKFILE_NAME)).toBe(before);
});

it("does not offer already answered conflicts to a group", async () => {
  await write("label.ts", "my label");
  await write("other.ts", "my other");
  prompt.select
    .mockReturnValueOnce(Effect.succeed("local"))
    .mockReturnValueOnce(Effect.succeed("group"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  await run("update", "card", "other");
  const selection = prompt.multiselect.mock.calls[0][0].options;
  expect(selection).toHaveLength(2);
  for (const name of ["label.ts", "other.ts", "card.ts"])
    expect(await read(name)).toBe(
      selection.some((o) => o.label.includes(name)) ? "remote" : "my " + name.slice(0, -3),
    );
});

it("rejects unknown group IDs without applying earlier decisions", async () => {
  await write("label.ts", "my label");
  const before = await read(LOCKFILE_NAME);
  prompt.select.mockReturnValueOnce(Effect.succeed("group"));
  prompt.multiselect.mockReturnValueOnce(Effect.succeed(["unknown"]));
  await expect(run("update", "card")).rejects.toThrow(/Invalid conflict selection/);
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect(await read("label.ts")).toBe("my label");
});

const guidedUpdate = () => {
  const intent = parseCliArgs(["update"], true, "false")!;
  intent.flags.cwd = cwd;
  return Effect.runPromise(
    commandProgram(intent).pipe(
      Effect.provideService(PromptPort, prompt),
      Effect.provide(createNodeFileSystemLive()),
    ),
  );
};

it("shows missing originals and allows cancellation after inspecting only planned writes", async () => {
  const before = await state();
  prompt.multiselect.mockReturnValueOnce(Effect.succeed(["0"]));
  prompt.select
    .mockReturnValueOnce(Effect.succeed("local"))
    .mockReturnValueOnce(Effect.succeed("diff"))
    .mockReturnValueOnce(Effect.succeed("cancel"));
  await expect(guidedUpdate()).rejects.toThrow(/cancelled/);
  expect(prompt.warn).toHaveBeenCalledWith(expect.stringContaining("doctor --bases"));
  expect(prompt.info).toHaveBeenCalledWith(expect.stringContaining("1 file conflict"));
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("+remote"));
  expect(prompt.log).not.toHaveBeenCalledWith(expect.stringContaining("other.ts"));
  expect(await state()).toEqual(before);
  expect(await read("label.ts")).toBe("base");
});

it.each(["save", "apply"])(
  "reviews the actual merge and respects private original choice %s",
  async (choice) => {
    vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
    try {
      const cache = createProjectCache(cwd);
      const original = "first\nmiddle\nlast\n";
      await manifest(item("card", { "card.ts": original }), item("other", { "other.ts": "base" }));
      await run("update", "card", "--overwrite", "--yes", "--save-base");
      await write("card.ts", "local\nmiddle\nlast\n");
      const incoming = "first\nmiddle\nnew\n";
      await manifest(item("card", { "card.ts": incoming }), item("other", { "other.ts": "base" }));
      prompt.select
        .mockReturnValueOnce(Effect.succeed("diff"))
        .mockReturnValueOnce(Effect.succeed(choice));
      await guidedUpdate();
      expect(prompt.info).toHaveBeenCalledWith(expect.stringContaining("1 automatic merge"));
      expect(prompt.log).toHaveBeenCalledWith(expect.stringMatching(/ local[\s\S]*\+new/));
      expect(await read("card.ts")).toBe("local\nmiddle\nnew\n");
      expect(await cache.read("base", computeHash(incoming))).toBe(
        choice === "save" ? incoming : undefined,
      );
      await guidedUpdate();
      expect(prompt.select).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it("does not recover an interrupted write while opening the guide", async () => {
  await write(JOURNAL_NAME, "pending");
  await expect(guidedUpdate()).rejects.toThrow(/pending operation/);
  expect(await read(JOURNAL_NAME)).toBe("pending");
  expect(prompt.multiselect).not.toHaveBeenCalled();
});
