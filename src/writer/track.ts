import { LockfileReader } from "@/execution/lockfile/reader.js";
import { assertNoPendingOperation } from "@/transactions/session.js";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { LockfileWriter } from "@/execution/lockfile/service.js";
import { readPlannedFile } from "@/workflows/diff.js";
import type { TrackingPlan } from "@/project/track.js";
import { saveBases } from "./bases.js";

export const writeTracking = (
  cwd: string,
  { next, previous, changes, executionPlan }: TrackingPlan,
) =>
  Effect.gen(function* () {
    if (!next)
      return yield* new ValidationError({
        message: "Only verified, new components can be tracked.",
      });
    for (const target of executionPlan.targets) yield* readPlannedFile(target);
    yield* assertNoPendingOperation(cwd);
    const lock = yield* LockfileWriter;
    if ((yield* (yield* LockfileReader).read(cwd)).hash !== previous.hash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry track.",
      });
    // One conditional atomic state write. Immutable cache entries may safely
    // outlive a failed write, and no source, package manager or journal is touched.
    yield* saveBases(cwd, changes);
    yield* lock.write(cwd, next, previous.hash);
  });
