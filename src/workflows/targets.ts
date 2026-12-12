import { Effect } from "effect";
import path from "node:path";
import { ConfigTag } from "@/core/context.js";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { isProjectFile } from "@/domain/pathPolicy.js";
import type { VFSFile, VFSOutput } from "@/execution/vfs/port.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";

// Validate the entire batch before opening the journal or creating directories.
export const inspectTargets = (cwd: string, output: VFSOutput) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const config = yield* ConfigTag;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const plannedHashes: Record<string, string> = {};
    const mutations: VFSFile[] = [];
    const paths = new Set<string>();
    let hasExternalFiles = false;
    for (const { id, content } of output.mutations) {
      const absolute = path.resolve(cwd, id);
      const { resolved, exists, regular } = yield* fs.inspectPath(absolute);
      const inside = isProjectFile(cwd, absolute) && isProjectFile(root, resolved);
      if (!inside && !config.install.allowOutsideProject) {
        return yield* new ValidationError({
          message: `Refusing to write outside project: ${absolute}`,
        });
      }
      const [first] = path.relative(root, resolved).split(path.sep);
      if (first === LOCKFILE_NAME || first === JOURNAL_NAME) {
        return yield* new ValidationError({
          message: "Cannot install files over regpick state files.",
        });
      }
      if (exists && !regular) {
        return yield* new ValidationError({ message: `Expected a regular file: ${absolute}` });
      }
      if (paths.has(resolved)) {
        return yield* new ValidationError({
          message:
            "Multiple registry files target the same path. Check resolve.targets and file targets.",
        });
      }
      paths.add(resolved);
      mutations.push({ id: resolved, content });
      // Only new files inside the project are eligible for automatic removal.
      if (!inside) hasExternalFiles = true;
      else if (!exists) plannedHashes[absolute] = computeHash(content);
    }
    for (const file of paths) {
      let parent = path.dirname(file);
      while (parent !== path.dirname(parent)) {
        if (paths.has(parent))
          return yield* new ValidationError({
            message: `A file is also required as a directory: ${parent}`,
          });
        parent = path.dirname(parent);
      }
    }
    return { checked: { ...output, mutations }, plannedHashes, hasExternalFiles };
  });
