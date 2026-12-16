import { projectMutation } from "@/execution/mutation.js";
import { Context, Effect } from "effect";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { LOCKFILE_NAME, type ProjectState } from "@/domain/models/state.js";
import { LOCKFILE_VERSION, LockfileSchema } from "@/execution/lockfile/schema.js";
import { checkedBytes, readState, writeState } from "../stateFile.js";
import { discardLinkedTemp } from "../fs/files.js";

const encode = checkedBytes(
  LockfileSchema,
  "Invalid proposed lockfile. Check the planned resources.",
);
export const lockfileBytes = (state: ProjectState) =>
  encode({ ...state, lockfileVersion: LOCKFILE_VERSION });

export class LockfileWriter extends Context.Service<
  LockfileWriter,
  {
    write(
      cwd: string,
      lockfile: ProjectState | Uint8Array,
      expectedHash: string | null,
      journalId?: string,
    ): Effect.Effect<void, FileSystemError>;
    removeCreated(
      cwd: string,
      expectedHash: string,
      journalId: string,
    ): Effect.Effect<void, FileSystemError>;
  }
>()("regpick/execution/LockfileWriter") {}

export const LockfileWriterService = LockfileWriter.of({
  write: (cwd, lockfile, expectedHash, journalId) =>
    Effect.gen(function* () {
      const bytes = lockfile instanceof Uint8Array ? lockfile : yield* lockfileBytes(lockfile);
      yield* writeState(path.join(cwd, LOCKFILE_NAME), bytes, expectedHash, journalId);
    }),
  removeCreated: (cwd, expectedHash, journalId) =>
    Effect.gen(function* () {
      // Recheck the file after the component rollback. Only the exact
      // lockfile created by this installation may be removed.
      const file = path.join(cwd, LOCKFILE_NAME);
      yield* projectMutation({
        try: () => discardLinkedTemp(file, journalId),
        catch: (cause) =>
          new FileSystemError({ message: "Failed to clean up lockfile link", cause }),
      });
      const { hash } = yield* readState(file, LockfileSchema);
      if (hash === null) return;
      if (hash !== expectedHash)
        return yield* new FileSystemError({ message: "Project lockfile changed during recovery." });
      yield* projectMutation({
        try: () => unlink(file),
        catch: (cause) => new FileSystemError({ message: `Failed to remove ${file}`, cause }),
      });
    }),
});
