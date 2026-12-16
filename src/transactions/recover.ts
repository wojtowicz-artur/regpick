import { LockfileReader } from "@/execution/lockfile/reader.js";
import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import { determineRecoveryAction, executeRecovery } from "@/execution/journal/recovery.js";
import { LockfileWriter } from "@/execution/lockfile/service.js";
import { FileSystemPort } from "@/execution/fs/port.js";

export type RecoveryReporter = {
  warn: (message: string) => Effect.Effect<void>;
  success: (message: string) => Effect.Effect<void>;
};

export const recoverPending = (cwd: string, report: RecoveryReporter) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const pending = yield* journal.read(cwd);
    if (!pending) return;
    const { entry, revision } = pending;

    const fs = yield* FileSystemPort;
    const reader = yield* LockfileReader;
    const lockfile = yield* LockfileWriter;
    const action = determineRecoveryAction(entry);
    yield* report.warn(`Previous incomplete operation detected. Recovering (${action})...`);
    const before = entry.lockfileBeforeHash ?? null;
    const rollback = action === "rollback_files" || action === "rollback_full";
    const expected = rollback ? before : entry.lockfileAfterHash;
    const changed = () =>
      new FileSystemError({
        message:
          "Recovery stopped because the lockfile changed. Back it up and review the journal before retrying.",
      });
    const checkLock = (hash: string | null) =>
      Effect.gen(function* () {
        if ((yield* reader.read(cwd)).hash !== hash) return yield* changed();
      });

    // Only commit_files can straddle the lockfile replacement. A retry may
    // also find the original bytes already restored.
    const current = yield* reader.read(cwd);
    let restoreLockfile: Effect.Effect<void, FileSystemError> = Effect.void;
    if (current.hash !== expected) {
      if (action !== "rollback_full" || current.hash !== entry.lockfileAfterHash)
        return yield* changed();
      restoreLockfile = entry.lockfileWasAbsent
        ? lockfile.removeCreated(cwd, current.hash, entry.id)
        : lockfile.write(cwd, yield* journal.readLockfileBackup(entry, cwd), current.hash);
    }
    yield* executeRecovery(entry, {
      checkRollback: () =>
        journal.checkRollback(revision, cwd).pipe(Effect.andThen(checkLock(current.hash))),
      restoreFiles: () => journal.restore(entry, cwd),
      removeFile: (file) =>
        fs.removeProjectFile(cwd, file, entry.plannedHashes[file], { journalId: entry.id }),
      restoreLockfile: () => restoreLockfile,
      deleteJournalEntry: () =>
        checkLock(expected).pipe(Effect.andThen(journal.clear(cwd, revision))),
      warn: report.warn,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FileSystemError({
            message: `Recovery failed: ${cause.message.replace(/\.$/, "")}. Check the journal before retrying.`,
            cause,
          }),
      ),
    );
    yield* report.success("Recovery completed.");
  });
