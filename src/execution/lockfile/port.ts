import { indexComponents } from "@/domain/componentIndex.js";
import { ValidationError, type FileSystemError } from "@/core/errors.js";
import { LockfileSchema, type RegpickLockfile } from "@/execution/lockfile/schema.js";
import { type ProjectState } from "@/domain/models/state.js";
import { Context, Effect } from "effect";
import { checkedBytes } from "../stateFile.js";

const encode = checkedBytes(
  LockfileSchema,
  "Invalid proposed lockfile. Check the planned resources.",
);
export const lockfileBytes = (state: ProjectState) => encode({ ...state, lockfileVersion: 5 });

type Snapshot = { value: RegpickLockfile; hash: string } | { value: null; hash: null };

export class LockfilePort extends Context.Service<
  LockfilePort,
  {
    read(cwd: string): Effect.Effect<Snapshot, FileSystemError>;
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
>()("LockfilePort") {}

function projectState(value: RegpickLockfile | null): ProjectState {
  if (!value) return { components: {} };
  const { lockfileVersion: _version, ...state } = value;
  return state;
}

export const readProjectState = (cwd: string) =>
  Effect.gen(function* () {
    const { value, hash } = yield* (yield* LockfilePort).read(cwd);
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
