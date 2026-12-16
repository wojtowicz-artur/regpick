import * as executor from "@/execution/exec/service.js";
import { Effect } from "effect";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commandProgram } from "@/bootstrap.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { createProjectCache } from "@/execution/cache.js";
import * as writer from "@/execution/fileWriter.js";
import { LockfileReader } from "@/execution/lockfile/reader.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { ProjectLive } from "@/execution/projectLayer.js";
import * as http from "@/execution/http/fetch.js";
import { JournalService } from "@/execution/journal/service.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { createMockPrompt } from "./helpers/integration.js";

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-bootstrap-"));
  await writeFile(path.join(cwd, "demo.ts"), "export const demo = 1;");
  await writeFile(
    path.join(cwd, "registry.json"),
    JSON.stringify({
      items: [{ name: "demo", files: [{ path: "demo.ts", content: "demo" }] }],
    }),
  );
  return () => rm(cwd, { force: true, recursive: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const install = (prompt: ReturnType<typeof createMockPrompt>, ...args: string[]) =>
  Effect.runPromise(
    commandProgram(
      parseCliArgs(["add", "registry.json", "demo", "--cwd", cwd, ...args], true, "false")!,
    ).pipe(Effect.provideService(PromptPort, prompt), Effect.provide(ProjectLive)),
  );

it("saves an interactive installation's verified original without opting into HTTP caching", async () => {
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  const prompt = createMockPrompt();
  await install(prompt);
  const cache = createProjectCache(cwd);
  expect(await cache.read("base", computeHash("demo"))).toBe("demo");
  expect(await cache.list()).toHaveLength(1);
  expect(prompt.info).toHaveBeenCalledWith(expect.stringContaining("Saved 1 private original"));
});

it.each(["--no-save-base", "--yes", "--diff", "--portable"])(
  "does not automatically retain private code for %s",
  async (flag) => {
    vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
    await install(createMockPrompt(), flag);
    expect(await createProjectCache(cwd).list()).toEqual([]);
  },
);

it("warns after an optional cache failure, while --save-base fails before writing", async () => {
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "demo.ts"));
  const prompt = createMockPrompt();
  await expect(install(prompt, "--save-base")).rejects.toThrow(/cache/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  await install(prompt);
  expect(await readdir(cwd)).toContain(LOCKFILE_NAME);
  expect(prompt.warn).toHaveBeenCalledWith(expect.stringContaining("could not be saved"));
});

it.each(["decline", "edit", "change lockfile"])(
  "guards the removal confirmation on %s",
  async (scenario) => {
    const prompt = createMockPrompt();
    const file = path.join(cwd, "demo.ts");
    const initial = await readFile(file, "utf8");
    const lock = path.join(cwd, LOCKFILE_NAME);
    const state = JSON.stringify({
      lockfileVersion: 5,
      components: {
        demo: {
          name: "demo",
          installedAt: "before",
          source: "registry.json",
          files: [{ path: "demo.ts", hash: computeHash(initial) }],
        },
      },
    });
    const other = JSON.stringify({ lockfileVersion: 5, components: {} });
    await writeFile(lock, state);
    prompt.confirm.mockReturnValueOnce(
      Effect.promise(async () => {
        if (scenario === "edit") await writeFile(file, "mine");
        if (scenario === "change lockfile") await writeFile(lock, other);
        return scenario !== "decline";
      }),
    );
    const run = Effect.runPromise(
      commandProgram(parseCliArgs(["remove", "demo", "--cwd", cwd])!).pipe(
        Effect.provideService(PromptPort, prompt),
        Effect.provide(ProjectLive),
      ),
    );
    await expect(run).rejects.toThrow(
      scenario === "decline" ? /Removal cancelled/ : /changed while planning/,
    );
    expect(prompt.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
    expect(await readFile(file, "utf8")).toBe(scenario === "edit" ? "mine" : initial);
    expect(await readFile(lock, "utf8")).toBe(scenario === "change lockfile" ? other : state);
    expect((await readdir(cwd)).filter((name) => name.startsWith(".regpick-"))).toEqual([]);
  },
);

it("picks from the shadcn index before fetching built files and dependencies", async () => {
  const write = (file: string, data: unknown) =>
    writeFile(path.join(cwd, file), JSON.stringify(data));
  await write("components.json", {
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@acme": "./{name}.json" },
  });
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["./src/*"] } } });
  await write("registry.json", {
    items: [
      { name: "unavailable", type: "registry:style", css: { body: { color: "red" } } },
      { name: "card", type: "registry:ui" },
    ],
  });
  await write("card.json", {
    name: "card",
    type: "registry:ui",
    files: [{ path: "card.tsx", content: "export const card=true" }],
    registryDependencies: ["@acme/icon"],
  });
  await write("icon.json", {
    name: "icon",
    type: "registry:ui",
    files: [{ path: "icon.tsx", content: "export const icon=true" }],
  });
  const prompt = createMockPrompt();
  prompt.selectItems.mockImplementationOnce((items) => {
    expect(items.map((item) => item.name)).toEqual(["@acme/unavailable", "@acme/card"]);
    return Effect.succeed([items[1]]);
  });
  const result = await Effect.runPromise(
    commandProgram(parseCliArgs(["add", "@acme", "--offline", "--dry-run", "--cwd", cwd])!).pipe(
      Effect.provideService(PromptPort, prompt),
      Effect.provide(ProjectLive),
    ),
  );
  expect(prompt.selectItems).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({
    status: "preview",
    components: [{ name: "@acme/icon" }, { name: "@acme/card" }],
  });
  expect(await readdir(cwd)).not.toContain("src");
});

it("refuses a journal created during confirmation before saving portable originals", async () => {
  const prompt = createMockPrompt();
  const journal = path.join(cwd, JOURNAL_NAME);
  prompt.confirmInstall.mockReturnValueOnce(
    Effect.promise(() => writeFile(journal, "other transaction")),
  );
  await expect(install(prompt, "--portable")).rejects.toThrow(/pending operation/);
  expect(await readFile(journal, "utf8")).toBe("other transaction");
  expect((await readdir(cwd)).sort()).toEqual([JOURNAL_NAME, "demo.ts", "registry.json"]);
});

it("rechecks package declarations changed during the install prompt before writing", async () => {
  const prompt = createMockPrompt();
  await writeFile(
    path.join(cwd, "registry.json"),
    JSON.stringify([
      { name: "demo", dependencies: ["react@18"], files: [{ path: "a.ts", content: "new" }] },
    ]),
  );
  prompt.confirmDependencyInstall.mockReturnValueOnce(
    Effect.promise(async () => {
      await writeFile(
        path.join(cwd, "package.json"),
        JSON.stringify({ dependencies: { react: "19" } }),
      );
      return false;
    }),
  );
  const intent = parseCliArgs(["add", "registry.json", "demo", "--cwd", cwd])!;
  await expect(
    Effect.runPromise(
      commandProgram(intent).pipe(
        Effect.provideService(PromptPort, prompt),
        Effect.provide(ProjectLive),
      ),
    ),
  ).rejects.toThrow(/package declarations changed/);
  expect((await readdir(cwd)).sort()).toEqual(["demo.ts", "package.json", "registry.json"]);
});

it.each([
  { args: ["status"], registry: false, recovery: false, writes: false },
  { args: ["doctor"], registry: false, recovery: false, writes: false },
  { args: ["cache", "list"], registry: false, recovery: false, writes: false },
  { args: ["init"], registry: false, recovery: true, writes: false },
  { args: ["pack", ".", "packed.json"], registry: false, recovery: true, writes: false },
  { args: ["list", "registry.json"], registry: true, recovery: false, writes: false },
  { args: ["validate", "registry.json"], registry: true, recovery: false, writes: false },
  {
    args: ["add", "registry.json", "demo", "--dry-run"],
    registry: true,
    recovery: false,
    writes: false,
  },
  { args: ["update", "--check"], registry: true, recovery: false, writes: false },
  { args: ["add", "registry.json", "demo", "--yes"], registry: true, recovery: true, writes: true },
])("scopes services for $args", async ({ args, registry, recovery, writes }) => {
  const request = vi.spyOn(http, "createFetchHttpLive");
  const journal = vi.spyOn(JournalService, "read");
  const fileWriter = vi.spyOn(writer, "createFileWriter");
  const intent = parseCliArgs([...args, "--cwd", cwd])!;
  await Effect.runPromise(
    commandProgram(intent).pipe(
      Effect.provideService(PromptPort, createMockPrompt()),
      Effect.provide(ProjectLive),
    ),
  );
  expect(request).toHaveBeenCalledTimes(Number(registry));
  expect(journal).toHaveBeenCalledTimes(Number(recovery));
  expect(fileWriter).toHaveBeenCalledTimes(Number(writes));
});

it("uses the supplied lockfile reader for status without a write session", async () => {
  await writeFile(path.join(cwd, LOCKFILE_NAME), "invalid");
  const read = vi.fn(() => Effect.succeed({ value: null, hash: null }));
  const intent = parseCliArgs(["status", "--cwd", cwd])!;
  const result = await Effect.runPromise(
    commandProgram(intent).pipe(
      Effect.provideService(PromptPort, createMockPrompt()),
      Effect.provideService(LockfileReader, { read }),
      Effect.provide(createNodeFileSystemLive()),
    ),
  );
  expect(result).toMatchObject({ command: "status", components: [] });
  expect(read).toHaveBeenCalledExactlyOnceWith(intent.flags.cwd);
});

it.each(["decline", "approve", "optional"] as const)(
  "handles %s package consent on an update",
  async (mode) => {
    const prompt = createMockPrompt();
    const run = (...args: string[]) =>
      Effect.runPromise(
        commandProgram(parseCliArgs([...args, "--cwd", cwd], true, "false")!).pipe(
          Effect.provideService(PromptPort, prompt),
          Effect.provide(ProjectLive),
        ),
      );
    const publish = (content: string, dependencies: string[]) =>
      writeFile(
        path.join(cwd, "registry.json"),
        JSON.stringify([
          { name: "demo", dependencies, files: [{ path: "card.ts", target: "card.ts", content }] },
        ]),
      );
    await publish("old", []);
    await install(prompt, "--yes");
    const lock = path.join(cwd, LOCKFILE_NAME);
    const before = await readFile(lock, "utf8");
    await publish("new", ["react@18"]);
    const preview = await run("update", "demo", "--diff");
    if (!preview || preview.command !== "update" || !preview.planId)
      throw new Error("Missing plan");
    const execute = vi.spyOn(executor, "installPackages").mockReturnValue(Effect.void);
    const journal = vi.spyOn(JournalService, "write");
    prompt.confirmDependencyInstall.mockReturnValueOnce(Effect.succeed(mode === "approve"));
    const apply =
      mode === "optional"
        ? run("update", "--all")
        : run("update", "demo", "--expect-plan", preview.planId);
    if (mode === "decline") {
      await expect(apply).rejects.toThrow(/Package installation was not approved/);
      expect(journal).not.toHaveBeenCalled();
      expect(await readFile(lock, "utf8")).toBe(before);
      expect(prompt.warn).not.toHaveBeenCalledWith(expect.stringContaining("installation skipped"));
    } else {
      await apply;
      expect(journal.mock.calls[0][0].installDependencies).toBe(mode === "approve");
      if (mode === "optional")
        expect(prompt.warn).toHaveBeenCalledWith(expect.stringContaining("installation skipped"));
    }
    expect(prompt.confirmDependencyInstall).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledTimes(mode === "approve" ? 1 : 0);
    if (mode === "approve")
      expect(execute).toHaveBeenCalledWith(cwd, [
        { command: "npm", args: ["install", "react@18"] },
      ]);
    expect(await readFile(path.join(cwd, "card.ts"), "utf8")).toBe(
      mode === "decline" ? "old" : "new",
    );
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  },
);
