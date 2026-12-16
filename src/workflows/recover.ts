import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { FileSystemError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import { determineRecoveryAction, executeRecovery } from "@/execution/journal/recovery.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";

export const recoverPending = (cwd: string) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const entry = yield* journal.read(cwd);
    if (!entry) return;

    const fs = yield* FileSystemPort;
    const lockfile = yield* LockfilePort;
    const prompt = yield* PromptPort;
    const action = determineRecoveryAction(entry);
    yield* prompt.warn(`Previous incomplete operation detected. Recovering (${action})...`);
    // A crash can happen on either side of the atomic lockfile replacement.
    // Refuse to roll back a third version written while the command was down.
    let restoreLockfile: Effect.Effect<void, FileSystemError> = Effect.void;
    if (action === "rollback_full") {
      const current = yield* lockfile.read(cwd);
      const unchanged = entry.lockfileWasAbsent
        ? current.hash === null
        : entry.lockfileBeforeHash
          ? current.hash === entry.lockfileBeforeHash
          : !!entry.lockfileBackup && isDeepStrictEqual(current.value, entry.lockfileBackup);
      if (!unchanged) {
        if (current.hash !== entry.lockfileAfterHash)
          return yield* new FileSystemError({
            message:
              "Recovery stopped because the lockfile changed. Back it up and review the journal before retrying.",
          });
        if (entry.lockfileWasAbsent)
          restoreLockfile = lockfile.removeCreated(cwd, current.hash, entry.id);
        else if (entry.lockfileBeforeHash)
          restoreLockfile = lockfile.write(
            cwd,
            yield* journal.readLockfileBackup(entry, cwd),
            current.hash,
          );
        else
          return yield* new FileSystemError({
            message:
              "Legacy journal has no verified lockfile backup. Preserve the project and journal, then recover with the original Regpick version.",
          });
      }
    }
    yield* executeRecovery(entry, {
      restoreFiles: () => journal.restore(entry, cwd),
      removeFile: (file) =>
        fs.removeProjectFile(cwd, file, entry.plannedHashes?.[file], { journalId: entry.id }),
      restoreLockfile: () => restoreLockfile,
      deleteJournalEntry: () => journal.clear(cwd, entry.id),
      warn: prompt.warn,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FileSystemError({
            message: `Recovery failed: ${cause.message.replace(/\.$/, "")}. Check the journal before retrying.`,
            cause,
          }),
      ),
    );
    yield* prompt.success("Recovery completed.");
  });
