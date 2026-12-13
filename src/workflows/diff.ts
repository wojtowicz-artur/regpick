import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { type FileChange, plannedContent } from "@/domain/changeSet.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Preview, interactive review and merge must use the exact bytes we planned.
export const readPlannedFile = (file: Pick<FileChange, "id" | "path" | "before">) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(file.id);
    const changed = () =>
      new ValidationError({
        message: `Target changed while planning: ${file.path}. Retry the command.`,
      });
    if (target.resolved !== file.before.resolved || target.exists !== (file.before.hash !== null))
      return yield* changed();
    if (!target.exists) return "";
    if (!target.regular) return yield* changed();
    const bytes = yield* fs.readFile(target.resolved);
    if (computeHash(bytes) !== file.before.hash) return yield* changed();
    return typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8");
  });

export const fileDiff = (file: FileChange) =>
  Effect.gen(function* () {
    const local = yield* readPlannedFile(file);
    const { createTwoFilesPatch } = yield* Effect.promise(() => import("diff"));
    return (
      createTwoFilesPatch(
        file.before.hash !== null ? "a/" + file.path : "/dev/null",
        "b/" + file.path,
        local,
        plannedContent(file),
        undefined,
        undefined,
        { timeout: 1000, context: 3 },
      ) ?? null
    );
  });
