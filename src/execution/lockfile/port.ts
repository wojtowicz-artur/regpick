import type { FileSystemError } from "@/core/errors.js";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { Context, Effect } from "effect";

export class LockfilePort extends Context.Service<
  LockfilePort,
  {
    read(
      cwd: string,
    ): Effect.Effect<{ value: RegpickLockfile; hash: string | null }, FileSystemError>;
    write(
      cwd: string,
      lockfile: RegpickLockfile,
      expectedHash: string | null,
    ): Effect.Effect<void, FileSystemError>;
    removeCreated(cwd: string, expectedHash: string): Effect.Effect<void, FileSystemError>;
  }
>()("LockfilePort") {}
