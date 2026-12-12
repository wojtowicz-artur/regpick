import { Effect } from "effect";
import path from "node:path";
import { LOCKFILE_NAME, LockfileSchema, type RegpickLockfile } from "@/domain/models/state.js";
import { readState, writeState } from "../stateFile.js";
import { LockfilePort } from "./port.js";

export const LockfileService = LockfilePort.of({
  read: (cwd) =>
    readState(path.join(cwd, LOCKFILE_NAME), LockfileSchema).pipe(
      Effect.map((stored): RegpickLockfile => stored ?? { lockfileVersion: 2, components: {} }),
    ),
  write: (cwd, lockfile) => writeState(path.join(cwd, LOCKFILE_NAME), lockfile),
});
