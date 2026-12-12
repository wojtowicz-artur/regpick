import { Effect } from "effect";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { LOCKFILE_NAME, LockfileSchema } from "@/domain/models/state.js";
import { readState, writeState } from "../stateFile.js";
import { discardLinkedTemp } from "../fs/files.js";
import { LockfilePort } from "./port.js";

export const LockfileService = LockfilePort.of({
  read: (cwd) =>
    readState(path.join(cwd, LOCKFILE_NAME), LockfileSchema).pipe(
      Effect.map(({ value, hash }) => ({
        value: value ?? { lockfileVersion: 2 as const, components: {} },
        hash,
      })),
    ),
  write: (cwd, lockfile, expectedHash, journalId) =>
    writeState(path.join(cwd, LOCKFILE_NAME), lockfile, expectedHash, journalId),
  removeCreated: (cwd, expectedHash, journalId) =>
    Effect.gen(function* () {
      // Recheck the file after the component rollback. Only the exact
      // lockfile created by this installation may be removed.
      const file = path.join(cwd, LOCKFILE_NAME);
      yield* Effect.tryPromise({
        try: () => discardLinkedTemp(file, journalId),
        catch: (cause) =>
          new FileSystemError({ message: "Failed to clean up lockfile link", cause }),
      });
      const { hash } = yield* readState(file, LockfileSchema);
      if (hash === null) return;
      if (hash !== expectedHash)
        return yield* new FileSystemError({ message: "Project lockfile changed during recovery." });
      yield* Effect.tryPromise({
        try: () => unlink(file),
        catch: (cause) => new FileSystemError({ message: `Failed to remove ${file}`, cause }),
      });
    }),
});
