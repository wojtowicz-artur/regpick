import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { computeHash } from "@/core/hash.js";
import { FileSystemError } from "@/core/errors.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { JournalService } from "@/execution/journal/service.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfileReader } from "@/execution/lockfile/reader.js";
import { LockfileWriter } from "@/execution/lockfile/service.js";
import { recoverPending } from "../recover.js";
import type { JournalEntry } from "@/execution/journal/schema.js";

const entry: JournalEntry = {
  id: "test-recovery-1",
  command: "add",
  status: "pending",
  currentStep: "transaction",
  hasExternalFiles: false,
  installDependencies: false,
  backups: [],
  lockfileWasAbsent: true,
  lockfileAfterHash: computeHash("after"),
  plannedHashes: { "/test/file1.ts": computeHash("one"), "/test/file2.ts": computeHash("two") },
  lastCompletedStep: "write_journal",
  plannedFiles: ["/test/file1.ts", "/test/file2.ts"],
  lockfilePath: "/test/regpick.lock.json",
};
const failure = (message: string) => Effect.fail(new FileSystemError({ message }));
function scenario(change: Partial<JournalEntry> = {}) {
  const pending = { ...entry, lastCompletedStep: "commit_files" as const, ...change };
  let hash: string | null =
    pending.lastCompletedStep === "write_journal" ? null : pending.lockfileAfterHash;
  let replaced = false;
  const revision = { id: pending.id, hash: computeHash("journal") };
  const warn = vi.fn(() => Effect.void);
  const success = vi.fn(() => Effect.void);
  const checkRollback = vi.fn<typeof JournalService.checkRollback>(() => Effect.void);
  const restore = vi.fn<typeof JournalService.restore>(() => Effect.void);
  const remove = vi.fn<(typeof FileSystemPort.Service)["removeProjectFile"]>(() => Effect.void);
  const clear = vi.fn<typeof JournalService.clear>(() =>
    replaced ? failure("changed journal") : Effect.void,
  );
  const removeCreated = vi.fn<(typeof LockfileWriter.Service)["removeCreated"]>(() =>
    Effect.sync(() => {
      hash = null;
    }),
  );
  const journal = {
    ...JournalService,
    read: () => Effect.succeed({ entry: pending, revision }),
    checkRollback,
    restore,
    clear,
    verify: () => (replaced ? failure("changed journal") : Effect.void),
  };
  const run = () =>
    Effect.runPromise(
      recoverPending("/test", { warn, success }).pipe(
        Effect.provideService(JournalPort, journal),
        Effect.provideService(LockfileReader, {
          read: () =>
            Effect.succeed(
              hash === null
                ? { value: null, hash: null }
                : { value: { lockfileVersion: 5 as const, components: {} }, hash },
            ),
        }),
        Effect.provideService(LockfileWriter, {
          write: () => Effect.die("unexpected write"),
          removeCreated,
        }),
        Effect.updateService(FileSystemPort, (fs) => ({ ...fs, removeProjectFile: remove })),
        Effect.provide(createNodeFileSystemLive()),
      ),
    );
  return {
    run,
    warn,
    success,
    checkRollback,
    restore,
    remove,
    clear,
    removeCreated,
    replaceJournal: () => {
      replaced = true;
    },
    editLock: () => {
      hash = computeHash("edit");
    },
    restored: () => {
      hash = null;
    },
  };
}
const backups = [{ path: "old.ts", before: computeHash("old"), after: computeHash("new") }];
describe("transaction recovery", () => {
  it.each(["replaceJournal", "editLock"] as const)(
    "stops before deletion after %s during restore",
    async (change) => {
      const s = scenario({ backups });
      s.restore.mockReturnValueOnce(Effect.sync(s[change]));
      await expect(s.run()).rejects.toThrow(/changed/);
      expect(s.remove).not.toHaveBeenCalled();
      expect(s.removeCreated).not.toHaveBeenCalled();
      expect(s.clear).not.toHaveBeenCalled();
    },
  );
  it("keeps the lockfile when the journal changes during deletion", async () => {
    const s = scenario();
    s.remove.mockReturnValueOnce(Effect.sync(s.replaceJournal));
    await expect(s.run()).rejects.toThrow(/changed/);
    expect(s.removeCreated).not.toHaveBeenCalled();
    expect(s.clear).not.toHaveBeenCalled();
  });
  it.each(["write_journal", "commit_files"] as const)(
    "rolls back after %s",
    async (lastCompletedStep) => {
      const s = scenario({ lastCompletedStep });
      await s.run();
      expect(s.checkRollback).toHaveBeenCalledBefore(s.remove);
      expect(s.remove.mock.calls).toEqual(
        entry.plannedFiles.map((file) => [
          "/test",
          file,
          entry.plannedHashes[file],
          { journalId: entry.id },
        ]),
      );
      expect(s.removeCreated).toHaveBeenCalledTimes(lastCompletedStep === "commit_files" ? 1 : 0);
      expect(s.clear).toHaveBeenCalledBefore(s.success);
    },
  );
  it("retries after the original lockfile state was already restored", async () => {
    const s = scenario();
    s.restored();
    await s.run();
    expect(s.removeCreated).not.toHaveBeenCalled();
    expect(s.clear).toHaveBeenCalledOnce();
  });
  it.each([
    ["commit_lockfile", false],
    ["commit_lockfile", true],
    ["reconcile_deps", true],
  ] as const)(
    "cleans up after %s with dependencies %s",
    async (lastCompletedStep, installDependencies) => {
      const s = scenario({ lastCompletedStep, installDependencies });
      await s.run();
      const incomplete = installDependencies && lastCompletedStep === "commit_lockfile";
      expect(s.warn).toHaveBeenCalledTimes(incomplete ? 2 : 1);
      if (incomplete)
        expect(s.warn).toHaveBeenCalledWith(
          expect.stringContaining("installation may be incomplete"),
        );
      expect(s.checkRollback).not.toHaveBeenCalled();
      expect(s.remove).not.toHaveBeenCalled();
      expect(s.removeCreated).not.toHaveBeenCalled();
      expect(s.clear).toHaveBeenCalledOnce();
    },
  );
  it.each(["checkRollback", "restore", "remove", "removeCreated", "clear"] as const)(
    "preserves recovery evidence on %s failure",
    async (operation) => {
      const s = scenario({ backups });
      s[operation].mockReturnValueOnce(failure("disk error"));
      await expect(s.run()).rejects.toThrow(/disk error/);
      if (operation === "checkRollback") expect(s.restore).not.toHaveBeenCalled();
      if (operation === "checkRollback" || operation === "restore")
        expect(s.remove).not.toHaveBeenCalled();
      if (operation !== "clear") {
        expect(s.clear).not.toHaveBeenCalled();
        if (operation !== "removeCreated") expect(s.removeCreated).not.toHaveBeenCalled();
      }
      expect(s.success).not.toHaveBeenCalled();
    },
  );
});
