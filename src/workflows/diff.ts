import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { FileChange } from "@/domain/changeSet.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Both --diff and the interactive review must show the exact file we planned.
export const fileDiff = (file: FileChange) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(file.id);
    const changed = () =>
      new ValidationError({
        message: `Target changed while planning: ${file.path}. Retry the command.`,
      });
    if (target.resolved !== file.before.resolved || target.exists !== (file.before.hash !== null))
      return yield* changed();
    let local = "";
    if (target.exists) {
      if (!target.regular) return yield* changed();
      const bytes = yield* fs.readFile(target.resolved);
      if (computeHash(bytes) !== file.before.hash) return yield* changed();
      local = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);
    }
    const { createTwoFilesPatch } = yield* Effect.promise(() => import("diff"));
    return (
      createTwoFilesPatch(
        target.exists ? "a/" + file.path : "/dev/null",
        "b/" + file.path,
        local,
        file.content,
        undefined,
        undefined,
        { timeout: 1000, context: 3 },
      ) ?? null
    );
  });
