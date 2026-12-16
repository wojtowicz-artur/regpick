import { projectMutation } from "@/execution/mutation.js";
import { Effect } from "effect";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
import { LockfileSchema, readableLockfileVersions } from "@/execution/lockfile/schema.js";
import { readState, writeState } from "../stateFile.js";
import { discardLinkedTemp } from "../fs/files.js";
import { lockfileBytes, LockfilePort } from "./port.js";

function lockfileGuidance(raw: unknown) {
  const version =
    raw && typeof raw === "object" && "lockfileVersion" in raw ? raw.lockfileVersion : undefined;
  if (
    typeof version === "number" &&
    Number.isSafeInteger(version) &&
    !readableLockfileVersions.some((v) => v === version)
  ) {
    const next =
      version === 1 || version === 2
        ? "Use Regpick 0.78.0 on a separate copy to migrate compatible state before upgrading."
        : "Use a Regpick release that supports this format.";
    return `Unsupported lockfile version ${version}. Expected v3, v4 or v5. Preserve the original file. ${next}`;
  }
  return undefined;
}

export const LockfileService = LockfilePort.of({
  read: (cwd) =>
    readState(
      path.join(cwd, LOCKFILE_NAME),
      LockfileSchema,
      "Check permissions and the lockfile format (v3–v5). Preserve the file and use a compatible Regpick version before retrying.",
      lockfileGuidance,
    ),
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
