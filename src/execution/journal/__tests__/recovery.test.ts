import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { computeHash } from "@/core/hash.js";
import type { JournalEntry } from "@/execution/journal/schema.js";
import { determineRecoveryAction, executeRecovery, type RecoveryPorts } from "../recovery.js";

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

const createPorts = () => ({
  checkRollback: vi.fn<RecoveryPorts["checkRollback"]>(() => Effect.void),
  restoreFiles: vi.fn<RecoveryPorts["restoreFiles"]>(() => Effect.void),
  removeFile: vi.fn<RecoveryPorts["removeFile"]>(() => Effect.void),
  restoreLockfile: vi.fn<RecoveryPorts["restoreLockfile"]>(() => Effect.void),
  deleteJournalEntry: vi.fn<RecoveryPorts["deleteJournalEntry"]>(() => Effect.void),
  warn: vi.fn<RecoveryPorts["warn"]>(() => Effect.void),
});

describe("journal recovery", () => {
  it.each([
    { lastCompletedStep: "commit_lockfile", installDependencies: false },
    { lastCompletedStep: "reconcile_deps", installDependencies: true },
  ] as const)("only clears the journal for %j", (change) => {
    expect(determineRecoveryAction({ ...entry, ...change })).toBe("cleanup_journal");
  });

  it.each(["write_journal", "commit_files"] as const)(
    "rolls back after %s and restores the lockfile only when necessary",
    async (lastCompletedStep) => {
      const ports = createPorts();
      const interrupted = { ...entry, lastCompletedStep };
      await Effect.runPromise(executeRecovery(interrupted, ports));
      expect(ports.checkRollback).toHaveBeenCalledBefore(ports.removeFile);
      expect(ports.removeFile.mock.calls).toEqual(entry.plannedFiles.map((file) => [file]));
      if (lastCompletedStep === "commit_files") {
        expect(ports.restoreLockfile).toHaveBeenCalledOnce();
      } else {
        expect(ports.restoreLockfile).not.toHaveBeenCalled();
      }
      expect(ports.deleteJournalEntry).toHaveBeenCalledOnce();
    },
  );

  it("warns about a possible dependency failure when package installation was requested", async () => {
    const ports = createPorts();
    await Effect.runPromise(
      executeRecovery(
        { ...entry, lastCompletedStep: "commit_lockfile", installDependencies: true },
        ports,
      ),
    );
    expect(ports.warn).toHaveBeenCalledOnce();
    expect(ports.checkRollback).not.toHaveBeenCalled();
    expect(ports.removeFile).not.toHaveBeenCalled();
    expect(ports.restoreLockfile).not.toHaveBeenCalled();
    expect(ports.deleteJournalEntry).toHaveBeenCalledOnce();
  });

  it("stops before any mutation when the rollback check fails", async () => {
    const ports = createPorts();
    ports.checkRollback.mockReturnValueOnce(Effect.fail(new Error("damaged backup")));
    const interrupted = {
      ...entry,
      lastCompletedStep: "commit_files" as const,
      backups: [{ path: "old.ts", before: computeHash("old"), after: computeHash("new") }],
    };
    await expect(Effect.runPromise(executeRecovery(interrupted, ports))).rejects.toThrow(
      /damaged backup/,
    );
    expect(ports.restoreFiles).not.toHaveBeenCalled();
    expect(ports.removeFile).not.toHaveBeenCalled();
    expect(ports.restoreLockfile).not.toHaveBeenCalled();
    expect(ports.deleteJournalEntry).not.toHaveBeenCalled();
  });

  it.each(["removeFile", "restoreLockfile", "deleteJournalEntry"] as const)(
    "propagates %s failures and stops recovery",
    async (operation) => {
      const ports = createPorts();
      ports[operation].mockReturnValueOnce(Effect.fail(new Error("disk error")));
      const result = await Effect.runPromise(
        executeRecovery({ ...entry, lastCompletedStep: "commit_files" }, ports).pipe(Effect.result),
      );
      expect(result).toMatchObject({ _tag: "Failure", failure: { message: "disk error" } });
      if (operation === "removeFile") expect(ports.restoreLockfile).not.toHaveBeenCalled();
      if (operation !== "deleteJournalEntry")
        expect(ports.deleteJournalEntry).not.toHaveBeenCalled();
    },
  );
});
