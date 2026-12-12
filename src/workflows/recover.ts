import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import { determineRecoveryAction, executeRecovery } from "@/execution/journal/recovery.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";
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
