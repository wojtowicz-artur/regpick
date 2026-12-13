import { Effect } from "effect";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { inspectRemoval, type Removal } from "@/project/remove.js";
import { createFileWriter } from "@/execution/fileWriter.js";
import { stylesheetWrites } from "@/workflows/stylesheets.js";
import { checkOwnership, inspectTargets } from "@/workflows/targets.js";
import { commitProjectChange } from "@/workflows/commit.js";

export const writeRemoval = (cwd: string, pending: Removal) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { previous, next, selected, inspection, lockHash, sheets } = pending;
    if ((yield* (yield* LockfilePort).read(cwd)).hash !== lockHash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry remove.",
      });
    yield* checkOwnership(cwd, pending.resources);
    if (
      !isDeepStrictEqual(
        inspection,
        yield* inspectRemoval(cwd, selected, sheets, pending.resources.files),
      )
    )
      return yield* new ValidationError({
        message: "Removal targets changed while planning. Retry the command.",
      });
    const { backups, root } = inspection;
    const css = yield* inspectTargets(
      cwd,
      sheets.map((sheet) => sheet.id),
      Effect.succeed(false),
      stylesheetWrites(sheets),
    );
    if (sheets.some((sheet) => !isDeepStrictEqual(sheet.before, css.snapshots.get(sheet.id))))
      return yield* new ValidationError({
        message: "Stylesheet changed while planning. Retry remove.",
      });
    yield* commitProjectChange({
      command: "remove",
      cwd,
      previous,
      next,
      backups: [...backups, ...css.backups],
      plannedHashes: {},
      hasExternalFiles: false,
      mutateFiles: (id) =>
        Effect.andThen(
          createFileWriter(fs).write(css.checked, id),
          Effect.forEach(
            backups,
            (file) =>
              fs.removeProjectFile(cwd, file.path, file.before, {
                expectedPath: path.resolve(root, file.path),
              }),
            { discard: true },
          ),
        ),
    });
  });
