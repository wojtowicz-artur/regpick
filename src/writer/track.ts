import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { JOURNAL_NAME } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { readPlannedFile } from "@/workflows/diff.js";
import type { TrackingPlan } from "@/project/track.js";
import { saveBases } from "./bases.js";

export const assertNoPendingOperation = (cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    if (yield* fs.pathExists(path.join(cwd, JOURNAL_NAME)))
      return yield* new ValidationError({
        message: "Resolve the pending operation before tracking files or applying a reviewed plan.",
      });
  });

export const writeTracking = (
  cwd: string,
  { next, previous, changes, candidates, sheets }: TrackingPlan,
) =>
  Effect.gen(function* () {
    if (!next)
      return yield* new ValidationError({
        message: "Only verified, new components can be tracked.",
      });
    for (const change of candidates) for (const file of change.files) yield* readPlannedFile(file);
    for (const sheet of sheets) yield* readPlannedFile(sheet);
    yield* assertNoPendingOperation(cwd);
    const lock = yield* LockfilePort;
    if ((yield* lock.read(cwd)).hash !== previous.hash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry track.",
      });
    // One conditional atomic state write. Immutable cache entries may safely
    // outlive a failed write, and no source, package manager or journal is touched.
    yield* saveBases(cwd, changes);
    yield* lock.write(cwd, next, previous.hash);
  });
