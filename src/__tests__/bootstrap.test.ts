import { Effect } from "effect";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { commandProgram } from "@/bootstrap.js";
import * as writer from "@/execution/fileWriter.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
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

afterEach(() => vi.restoreAllMocks());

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
        Effect.provide(createNodeFileSystemLive()),
      ),
    ),
  ).rejects.toThrow(/package declarations changed/);
  expect((await readdir(cwd)).sort()).toEqual(["demo.ts", "package.json", "registry.json"]);
});

it.each([
  { args: ["status"], registry: false, recovery: false, writes: false },
  { args: ["doctor"], registry: false, recovery: false, writes: false },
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
      Effect.provide(createNodeFileSystemLive()),
    ),
  );
  expect(request).toHaveBeenCalledTimes(Number(registry));
  expect(journal).toHaveBeenCalledTimes(Number(recovery));
  expect(fileWriter).toHaveBeenCalledTimes(Number(writes));
});
