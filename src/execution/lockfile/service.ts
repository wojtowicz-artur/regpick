import { Effect } from "effect";
import path from "node:path";
import { LOCKFILE_NAME, LockfileSchema } from "@/domain/models/state.js";
import { readState, writeState } from "../stateFile.js";
import { LockfilePort } from "./port.js";

export const LockfileService = LockfilePort.of({
  read: (cwd) =>
    readState(path.join(cwd, LOCKFILE_NAME), LockfileSchema).pipe(
      Effect.map(({ value, hash }) => ({
        value: value ?? { lockfileVersion: 2 as const, components: {} },
        hash,
      })),
    ),
  write: (cwd, lockfile, expectedHash) =>
    writeState(path.join(cwd, LOCKFILE_NAME), lockfile, expectedHash),
});
