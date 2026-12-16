import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import { determineRecoveryAction, executeRecovery } from "@/execution/journal/recovery.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileSystemPort } from "@/execution/fs/port.js";

export type RecoveryReporter = {
  warn: (message: string) => Effect.Effect<void>;
  success: (message: string) => Effect.Effect<void>;
};

export const recoverPending = (cwd: string, report: RecoveryReporter) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const entry = yield* journal.read(cwd);
    if (!entry) return;

    const fs = yield* FileSystemPort;
    const lockfile = yield* LockfilePort;
    const action = determineRecoveryAction(entry);
    yield* report.warn(`Previous incomplete operation detected. Recovering (${action})...`);
    // A crash can happen on either side of the atomic lockfile replacement.
    // Refuse to roll back a third version written while the command was down.
    let restoreLockfile: Effect.Effect<void, FileSystemError> = Effect.void;
    if (action === "rollback_full") {
      const current = yield* lockfile.read(cwd);
      const before = entry.lockfileWasAbsent ? null : entry.lockfileBeforeHash;
      if (current.hash !== before) {
        if (current.hash !== entry.lockfileAfterHash)
          return yield* new FileSystemError({
            message:
              "Recovery stopped because the lockfile changed. Back it up and review the journal before retrying.",
          });
        if (entry.lockfileWasAbsent)
          restoreLockfile = lockfile.removeCreated(cwd, current.hash, entry.id);
        else
          restoreLockfile = lockfile.write(
            cwd,
            yield* journal.readLockfileBackup(entry, cwd),
            current.hash,
          );
      }
    }
    yield* executeRecovery(entry, {
      restoreFiles: () => journal.restore(entry, cwd),
      removeFile: (file) =>
        fs.removeProjectFile(cwd, file, entry.plannedHashes[file], { journalId: entry.id }),
      restoreLockfile: () => restoreLockfile,
      deleteJournalEntry: () => journal.clear(cwd, entry.id),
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
