import { Effect } from "effect";
import { rm } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { JOURNAL_NAME, JournalSchema } from "@/domain/models/state.js";
import { readState, writeState } from "../stateFile.js";
import { JournalPort } from "./port.js";

const journalPath = (cwd: string) => path.join(cwd, JOURNAL_NAME);
const read = (cwd: string) => readState(journalPath(cwd), JournalSchema);

export const JournalService = JournalPort.of({
  read,
  write: (entry, cwd) => writeState(journalPath(cwd), entry),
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
    Effect.tryPromise({
      try: () => rm(journalPath(cwd), { force: true }),
      catch: (cause) =>
        new FileSystemError({
          message: `Failed to clear ${journalPath(cwd)}`,
          cause,
        }),
    }),
});
