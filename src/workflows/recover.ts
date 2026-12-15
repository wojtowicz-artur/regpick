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
    if (action === "rollback_full" && entry.lockfileBackup) {
      const current = yield* lockfile.read(cwd);
      const unchanged = entry.lockfileBeforeHash
        ? current.hash === entry.lockfileBeforeHash
        : entry.lockfileWasAbsent
          ? current.hash === null
          : (current.hash !== null || !!entry.lockfileAfterHash) &&
            isDeepStrictEqual(current.value, entry.lockfileBackup);
      // Older journals have no hash for the proposed state. They can
      // restore an absent lockfile but cannot verify a different one.
      if (!unchanged && current.hash !== (entry.lockfileAfterHash ?? null))
        return yield* new FileSystemError({
          message:
            "Recovery stopped because the lockfile changed. Back it up and review the journal before retrying.",
        });
      // When the replacement never happened, leave the original file (or
      // its absence) intact. A rollback must also reject late editor saves.
      if (!unchanged)
        restoreLockfile =
          entry.lockfileWasAbsent && entry.lockfileAfterHash
            ? lockfile.removeCreated(cwd, entry.lockfileAfterHash, entry.id)
            : lockfile.write(
                cwd,
                entry.lockfileBeforeHash
                  ? yield* journal.readLockfileBackup(entry, cwd)
                  : entry.lockfileBackup,
                current.hash,
              );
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
