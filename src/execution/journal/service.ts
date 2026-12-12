import { Effect } from "effect";
import { rm } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { JOURNAL_NAME, JournalSchema } from "@/domain/models/state.js";
import { readState, writeState } from "../stateFile.js";
import { saveBackups, discardBackups, restoreBackups } from "./backups.js";
import { JournalPort } from "./port.js";

const journalPath = (cwd: string) => path.join(cwd, JOURNAL_NAME);
const read = (cwd: string) => readState(journalPath(cwd), JournalSchema);

export const JournalService = JournalPort.of({
  read,
  write: (entry, cwd) =>
    writeState(journalPath(cwd), entry).pipe(
      Effect.zipRight(
        Effect.tryPromise({
          try: () => saveBackups(cwd, entry),
          catch: (cause) =>
            new FileSystemError({ message: "Failed to back up project files", cause }),
        }),
      ),
    ),
  restore: (entry, cwd) =>
    Effect.tryPromise({
      try: () => restoreBackups(cwd, entry),
      catch: (cause) =>
        new FileSystemError({ message: `Failed to restore backups: ${String(cause)}`, cause }),
    }),
  updateStep: (journalId, completedStep, cwd) =>
    Effect.gen(function* () {
      const entry = yield* read(cwd);
      if (entry?.id !== journalId) {
        return yield* new FileSystemError({
          message: `Journal ID mismatch in ${journalPath(cwd)}`,
        });
      }
      yield* writeState(journalPath(cwd), { ...entry, lastCompletedStep: completedStep });
    }),
  clear: (cwd) =>
    Effect.gen(function* () {
      const entry = yield* read(cwd);
      yield* Effect.tryPromise({
        try: async () => {
          if (entry) await discardBackups(cwd, entry);
          await rm(journalPath(cwd), { force: true });
        },
        catch: (cause) => new FileSystemError({ message: String(cause), cause }),
      });
    }).pipe(
      Effect.mapError(
        (cause) => new FileSystemError({ message: `Failed to clear ${journalPath(cwd)}`, cause }),
      ),
    ),
});
