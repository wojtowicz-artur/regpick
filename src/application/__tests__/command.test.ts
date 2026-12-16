import { Effect } from "effect";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { JOURNAL_NAME } from "@/domain/models/state.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { JournalService } from "@/execution/journal/service.js";
import { runWriteCommand, type WriteIntent } from "../command.js";

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-session-"));
  await writeFile(path.join(cwd, JOURNAL_NAME), "preserve");
  return () => {
    vi.restoreAllMocks();
    return rm(cwd, { recursive: true, force: true });
  };
});

const cases: [string, (cwd: string) => WriteIntent, boolean][] = [
  [
    "reviewed update",
    (cwd) => ({ command: "update", flags: { cwd, expectPlan: "a".repeat(64) } }),
    false,
  ],
  ["guided update", (cwd) => ({ command: "update", flags: { cwd, guidedUpdate: true } }), false],
  ["tracking", (cwd) => ({ command: "track", source: "registry.json", flags: { cwd } }), false],
  [
    "registry edit",
    (cwd) => ({ command: "registry", operation: "remove", key: "ui", flags: { cwd } }),
    false,
  ],
  [
    "configuration edit",
    (cwd) => ({ command: "config", operation: "unset", key: "install", flags: { cwd } }),
    false,
  ],
  [
    "shadcn pack",
    (cwd) => ({ command: "pack", source: ".", output: "out", flags: { cwd, format: "shadcn" } }),
    false,
  ],
  ["pack", (cwd) => ({ command: "pack", source: ".", output: "out", flags: { cwd } }), true],
  ["init", (cwd) => ({ command: "init", flags: { cwd } }), true],
  ["remove", (cwd) => ({ command: "remove", flags: { cwd, components: ["card"] } }), true],
  ["add", (cwd) => ({ command: "add", source: "registry.json", flags: { cwd } }), true],
  ["update", (cwd) => ({ command: "update", flags: { cwd } }), true],
];

it.each(cases)(
  "%s preserves an unreadable journal and stops before planning",
  async (_, intent, recovers) => {
    const read = vi.spyOn(JournalService, "read");
    const plan = vi.fn();
    const report = { warn: () => Effect.void, success: () => Effect.void };
    const result = await Effect.runPromise(
      runWriteCommand(intent(cwd), report, Effect.sync(plan)).pipe(
        Effect.provide(createNodeFileSystemLive()),
        Effect.result,
      ),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: recovers ? "FileSystemError" : "ValidationError" },
    });
    expect(read).toHaveBeenCalledTimes(Number(recovers));
    expect(plan).not.toHaveBeenCalled();
    expect(await readdir(cwd)).toEqual([JOURNAL_NAME]);
    expect(await readFile(path.join(cwd, JOURNAL_NAME), "utf8")).toBe("preserve");
  },
);
