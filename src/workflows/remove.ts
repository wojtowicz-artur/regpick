import { Effect } from "effect";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { RemoveIntent } from "@/domain/models/intent.js";
import type { RemovalFile, RemovalResult } from "@/domain/models/results.js";
import { isStatePath, type ComponentLockItem, type FileBackup } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { selectRemoval } from "@/domain/removePlan.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { commitProjectChange } from "./commit.js";
import { checkOwnership } from "./targets.js";

type Selected = [string, ComponentLockItem][];

const inspectRemoval = (cwd: string, selected: Selected) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const backups: FileBackup[] = [];
    const components: RemovalResult["components"] = [];
    const paths = new Set<string>();
    for (const [key, record] of selected) {
      const files: RemovalFile[] = [];
      const skipped = new Set(record.skippedPaths?.map((file) => path.resolve(cwd, file)));
      for (const file of record.files) {
        const absolute = path.resolve(cwd, file.path);
        const relative = path.relative(cwd, absolute);
        if (!isProjectFile(cwd, absolute)) {
          files.push({ path: file.path, action: "keep_external" });
          continue;
        }
        if (isStatePath(relative) || skipped.has(absolute))
          return yield* new ValidationError({ message: `Protected removal target: ${file.path}` });
        const target = yield* fs.inspectPath(absolute);
        // Never follow a changed symlink or remove a directory. Only a
        // regular file at the original project-relative destination qualifies.
        let action: RemovalFile["action"];
        if (!isProjectFile(root, target.resolved)) action = "keep_external";
        else if (
          isGitMetadata(relative) ||
          isGitMetadata(path.relative(root, target.resolved)) ||
          target.resolved !== path.resolve(root, relative) ||
          (target.exists && !target.regular)
        )
          action = "keep_unsafe";
        else if (!target.exists) action = "missing";
        else if (!file.hash) action = "keep_unknown";
        else if (computeHash(yield* fs.readFile(target.resolved)) !== file.hash)
          action = "keep_modified";
        else {
          if (paths.has(target.resolved))
            return yield* new ValidationError({
              message: `Duplicate removal target: ${file.path}`,
            });
          paths.add(target.resolved);
          action = "delete";
          backups.push({ path: relative, before: file.hash, after: null, mode: target.mode });
        }
        files.push({ path: file.path, action });
      }
      for (const skipped of record.skippedPaths ?? [])
        files.push({ path: skipped, action: "keep_skipped" });
      components.push({
        name: record.name ?? key,
        source: record.source ?? null,
        version: record.version ?? null,
        files,
      });
    }
    const result: RemovalResult = { command: "remove", status: "preview", components };
    return { result, backups, root };
  });

export const planRemoval = ({ flags }: RemoveIntent, sources: Record<string, string>) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const { value: previous } = yield* lockfile.read(flags.cwd);
    const { selected, next } = yield* selectRemoval(previous, flags, sources);
    yield* checkOwnership(flags.cwd, previous, next);
    const inspection = yield* inspectRemoval(flags.cwd, selected);
    return { previous, next, selected, inspection };
  });

type Removal = Effect.Success<ReturnType<typeof planRemoval>>;

export const applyRemoval = ({ flags: { cwd, yes } }: RemoveIntent, pending: Removal) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const fs = yield* FileSystemPort;
    const { previous, next, selected, inspection } = pending;
    if (!yes) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message:
            "Review remove --dry-run, then use --yes to remove components in a non-interactive terminal.",
        });
      const confirmed = yield* prompt.confirm({
        message: "Remove the selected components and delete only the files marked for deletion?",
        initialValue: false,
      });
      if (!confirmed) return yield* new UserCancelled({ message: "Removal cancelled." });
    }
    yield* checkOwnership(cwd, previous, next);
    if (!isDeepStrictEqual(inspection, yield* inspectRemoval(cwd, selected)))
      return yield* new ValidationError({
        message: "Removal targets changed while planning. Retry the command.",
      });
    const { backups, root } = inspection;
    yield* commitProjectChange({
      command: "remove",
      cwd,
      previous,
      next,
      backups,
      plannedHashes: {},
      hasExternalFiles: false,
      mutateFiles: () =>
        Effect.forEach(
          backups,
          (file) =>
            fs.removeProjectFile(cwd, file.path, file.before, {
              expectedPath: path.resolve(root, file.path),
            }),
          { discard: true },
        ),
    });
    yield* prompt.success(`Removed ${countLabel(selected.length, "component")}.`);
  });
