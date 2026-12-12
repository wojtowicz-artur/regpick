import type { FileSystemError } from "@/core/errors.js";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { Context, Effect } from "effect";

export class LockfilePort extends Context.Service<
  LockfilePort,
  {
    read(cwd: string): Effect.Effect<RegpickLockfile, FileSystemError>;
    write(cwd: string, lockfile: RegpickLockfile): Effect.Effect<void, FileSystemError>;
  }
>()("LockfilePort") {}
