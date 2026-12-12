import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { JournalEntry } from "@/domain/models/state.js";
import { determineRecoveryAction, executeRecovery, type RecoveryPorts } from "../recovery.js";

const entry: JournalEntry = {
  id: "test-recovery-1",
  command: "add",
  status: "pending",
  currentStep: "write_journal",
  lastCompletedStep: "write_journal",
  plannedFiles: ["/test/file1.ts", "/test/file2.ts"],
  lockfilePath: "/test/regpick.lock.json",
  lockfileBackup: { lockfileVersion: 2, components: {} },
};

const createPorts = () => ({
  restoreFiles: vi.fn<RecoveryPorts["restoreFiles"]>(() => Effect.void),
  removeFile: vi.fn<RecoveryPorts["removeFile"]>(() => Effect.void),
  restoreLockfile: vi.fn<RecoveryPorts["restoreLockfile"]>(() => Effect.void),
  deleteJournalEntry: vi.fn<RecoveryPorts["deleteJournalEntry"]>(() => Effect.void),
  warn: vi.fn<RecoveryPorts["warn"]>(() => Effect.void),
});

describe("journal recovery", () => {
  it.each([
    { status: "completed" },
    { lastCompletedStep: "collect_intent" },
    { lastCompletedStep: "commit_lockfile", command: "update" },
    { lastCompletedStep: "commit_lockfile", installDependencies: false },
    { lastCompletedStep: "reconcile_deps" },
    { lastCompletedStep: "finalize" },
  ] as const)("only clears the journal for %j", (change) => {
    expect(determineRecoveryAction({ ...entry, ...change })).toBe("cleanup_journal");
  });

  it.each(["write_journal", "transform_files", "commit_files"] as const)(
    "rolls back after %s and restores the lockfile only when necessary",
    async (lastCompletedStep) => {
      const ports = createPorts();
      const interrupted = { ...entry, lastCompletedStep };
      await Effect.runPromise(executeRecovery(interrupted, ports));
      expect(ports.removeFile.mock.calls).toEqual(entry.plannedFiles.map((file) => [file]));
      if (lastCompletedStep === "commit_files") {
        expect(ports.restoreLockfile).toHaveBeenCalledWith(entry.lockfileBackup);
      } else {
        expect(ports.restoreLockfile).not.toHaveBeenCalled();
      }
      expect(ports.deleteJournalEntry).toHaveBeenCalledOnce();
    },
  );

  it("warns about a possible dependency failure on legacy add journals", async () => {
    const ports = createPorts();
    await Effect.runPromise(
      executeRecovery({ ...entry, lastCompletedStep: "commit_lockfile" }, ports),
    );
    expect(ports.warn).toHaveBeenCalledOnce();
    expect(ports.removeFile).not.toHaveBeenCalled();
    expect(ports.restoreLockfile).not.toHaveBeenCalled();
    expect(ports.deleteJournalEntry).toHaveBeenCalledOnce();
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
