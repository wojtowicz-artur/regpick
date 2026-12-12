import { Effect } from "effect";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { computeHash } from "@/core/hash.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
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
    if (action === "rollback_full" && entry.lockfileAfterHash) {
      const current = yield* lockfile.read(cwd);
      if (!isDeepStrictEqual(current, entry.lockfileBackup)) {
        const content = yield* fs.readFile(path.join(cwd, LOCKFILE_NAME));
        if (computeHash(content) !== entry.lockfileAfterHash)
          return yield* new FileSystemError({
            message:
              "Recovery stopped because the lockfile changed. Review the journal before retrying.",
          });
      }
    }
    yield* executeRecovery(entry, {
      restoreFiles: () => journal.restore(entry, cwd),
      removeFile: (file) => fs.removeProjectFile(cwd, file, entry.plannedHashes?.[file]),
      restoreLockfile: (backup) => lockfile.write(cwd, backup),
      deleteJournalEntry: () => journal.clear(cwd),
      warn: prompt.warn,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FileSystemError({
            message: `Recovery failed: ${cause.message}. Check the journal before retrying.`,
            cause,
          }),
      ),
    );
    yield* prompt.success("Recovery completed.");
  });
