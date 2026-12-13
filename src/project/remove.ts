import { Effect } from "effect";
import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { RemoveIntent } from "@/domain/models/intent.js";
import type { RemovalFile, RemovalResult } from "@/domain/models/results.js";
import { isStatePath, type ComponentLockItem, type FileBackup } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { indexResources } from "@/domain/resources.js";
import { selectRemoval } from "@/domain/removePlan.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { planStylesheets, cssView, type StylesheetPlan } from "@/workflows/stylesheets.js";
import { checkOwnership } from "@/workflows/targets.js";

type Selected = [string, ComponentLockItem][];

export const inspectRemoval = (cwd: string, selected: Selected, sheets: StylesheetPlan[]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const backups: FileBackup[] = [];
    const components: RemovalResult["components"] = [];
    const paths = new Set<string>();
    const snapshots = [];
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
        const snapshot: { path: string; resolved: string; hash?: string; mode?: number } = {
          path: file.path,
          resolved: target.resolved,
          mode: target.mode,
        };
        snapshots.push(snapshot);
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
        else {
          snapshot.hash = computeHash(yield* fs.readFile(target.resolved));
          if (snapshot.hash !== file.hash) {
            files.push({ path: file.path, action: "keep_modified" });
            continue;
          }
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
    const result: RemovalResult = {
      command: "remove",
      status: "preview",
      components,
      ...cssView(sheets),
    };
    return { result, backups, root, snapshots };
  });

export const planRemoval = ({ flags }: RemoveIntent, sources: Record<string, string>) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const { value: previous, hash: lockHash } = yield* lockfile.read(flags.cwd);
    const { selected, next } = yield* selectRemoval(previous, flags, sources);
    const resources = indexResources(previous, next);
    yield* checkOwnership(flags.cwd, resources);
    const { sheets } = yield* planStylesheets(flags.cwd, resources, next);
    const inspection = yield* inspectRemoval(flags.cwd, selected, sheets);
    return { previous, next, selected, inspection, lockHash, sheets, resources };
  });

export type Removal = Effect.Success<ReturnType<typeof planRemoval>>;
