import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { inspectRemoval, type Removal } from "@/project/remove.js";
import { createFileWriter, FileWriter } from "@/execution/fileWriter.js";
import { checkOwnership } from "@/workflows/targets.js";
import { commitChanges } from "@/workflows/commit.js";

export const writeRemoval = (cwd: string, pending: Removal) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { previous, next, selected, inspection, lockHash, documents } = pending;
    if ((yield* (yield* LockfilePort).read(cwd)).hash !== lockHash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry remove.",
      });
    yield* checkOwnership(cwd, pending.resources);
    if (
      !isDeepStrictEqual(
        inspection,
        yield* inspectRemoval(cwd, selected, documents, pending.resources.files),
      )
    )
      return yield* new ValidationError({
        message: "Removal targets changed while planning. Retry the command.",
      });
    yield* commitChanges({
      command: "remove",
      cwd,
      previous,
      next,
      executionPlan: pending.executionPlan,
    }).pipe(Effect.provideService(FileWriter, createFileWriter(fs)));
  });
