import path from "node:path";
import { Context, Effect, Layer } from "effect";
import { indexComponents } from "@/domain/componentIndex.js";
import { ValidationError, type FileSystemError } from "@/core/errors.js";
import { LOCKFILE_NAME, type ProjectState } from "@/domain/models/state.js";
import { readState } from "../stateFile.js";
import { LockfileSchema, readableLockfileVersions, type RegpickLockfile } from "./schema.js";

type Snapshot = { value: RegpickLockfile; hash: string } | { value: null; hash: null };

export class LockfileReader extends Context.Service<
  LockfileReader,
  {
    read(cwd: string): Effect.Effect<Snapshot, FileSystemError>;
  }
>()("regpick/execution/LockfileReader") {}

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

export const LockfileReaderLive = Layer.succeed(LockfileReader, {
  read: (cwd) =>
    readState(
      path.join(cwd, LOCKFILE_NAME),
      LockfileSchema,
      "Check permissions and the lockfile format (v3–v5). Preserve the file and use a compatible Regpick version before retrying.",
      lockfileGuidance,
    ),
});

function projectState(value: RegpickLockfile | null): ProjectState {
  if (!value) return { components: {} };
  const { lockfileVersion: _version, ...state } = value;
  return state;
}

export const readProjectState = Effect.fnUntraced(function* (cwd: string) {
  const { value, hash } = yield* (yield* LockfileReader).read(cwd);
  const state = projectState(value);
  // Validate the entire snapshot before filtering owners or loading a registry.
  // Recovery reads raw snapshots separately and never selects owners.
  const bySource = yield* Effect.try({
    try: () => indexComponents(state, cwd),
    catch: (cause) =>
      cause instanceof ValidationError
        ? cause
        : new ValidationError({ message: "Cannot index installed components.", cause }),
  });
  return { value: state, hash, bySource };
});
