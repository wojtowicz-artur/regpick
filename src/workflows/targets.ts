import { Effect } from "effect";
import path from "node:path";
import { ConfigTag } from "@/interfaces/config/port.js";
import { type AppError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { Snapshot } from "@/domain/changeSet.js";
import { isStatePath, type RegpickLockfile, type FileBackup } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import type { CheckedWrite, Write } from "@/domain/models/plan.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Validate the entire batch before opening the journal or creating directories.
export const inspectInstallTargets = (
  cwd: string,
  targets: string[],
  writes: readonly Write[] = [],
) =>
  inspectTargets(
    cwd,
    targets,
    Effect.map(ConfigTag, (config) => config.install.allowOutsideProject),
    writes,
  );

// Registry authors can check the same output policy without reading the
// contents of any existing installation or project files.
export const resolveTargets = <R>(
  cwd: string,
  targets: string[],
  allowOutside: Effect.Effect<boolean, AppError, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const paths = new Set<string>();
    const destinations = [];
    for (const id of targets) {
      const absolute = path.resolve(cwd, id);
      const { resolved, exists, regular } = yield* fs.inspectPath(absolute);
      const inside = isProjectFile(cwd, absolute) && isProjectFile(root, resolved);
      if (!inside && !(yield* allowOutside)) {
        return yield* new ValidationError({
          message: `Refusing to access a path outside project: ${absolute}`,
        });
      }
      const relative = path.relative(cwd, absolute);
      const physical = path.relative(root, resolved);
      if (isGitMetadata(relative) || isGitMetadata(physical))
        return yield* new ValidationError({ message: `Protected Git metadata path: ${absolute}` });
      if (isStatePath(relative) || isStatePath(physical)) {
        return yield* new ValidationError({
          message: "Cannot install files over regpick state files.",
        });
      }
      if (exists && !regular) {
        return yield* new ValidationError({ message: `Expected a regular file: ${absolute}` });
      }
      if (paths.has(resolved)) {
        return yield* new ValidationError({
          message: `Multiple registry files target the same path: ${absolute}. Check resolve.targets and file targets.`,
        });
      }
      paths.add(resolved);
      destinations.push({ id, resolved, exists, inside });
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
    return { root, destinations };
  });

export const inspectTargets = <R>(
  cwd: string,
  targets: string[],
  allowOutside: Effect.Effect<boolean, AppError, R>,
  writes: readonly Write[] = [],
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const backups: FileBackup[] = [];
    const plannedHashes: Record<string, string> = {};
    const checked: CheckedWrite[] = [];
    const byId = new Map(writes.map((file) => [file.id, file]));
    const snapshots = new Map<string, Snapshot>();
    let hasExternalFiles = false;
    const { root, destinations } = yield* resolveTargets(cwd, targets, allowOutside);
    for (const { id, resolved, exists, inside } of destinations) {
      const hash = exists ? computeHash(yield* fs.readFile(resolved)) : null;
      snapshots.set(id, { resolved, hash });
      const write = byId.get(id);
      if (!write) continue;
      checked.push({ id: resolved, content: write.content, expectedHash: hash });
      // Only new files inside the project are eligible for automatic removal.
      if (!inside) hasExternalFiles = true;
      else if (hash === null)
        plannedHashes[path.resolve(cwd, path.relative(root, resolved))] = computeHash(
          write.content,
        );
      else
        backups.push({
          path: path.relative(root, resolved),
          before: hash,
          after: computeHash(write.content),
        });
    }
    return { backups, snapshots, checked, plannedHashes, hasExternalFiles };
  });

// Compare physical destinations, including aliases through a symlinked directory.
// Check both states so a single command cannot silently transfer ownership.
export const checkOwnership = (cwd: string, previous: RegpickLockfile, next: RegpickLockfile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const owners = new Map<string, string>();
    const styles = new Set<string>();
    for (const state of previous === next ? [previous] : [previous, next]) {
      for (const [key, record] of Object.entries(state.components)) {
        if (state !== previous && previous.components[key] === record) continue;
        for (const variable of record.cssVariables ?? []) styles.add(variable.path);
        for (const file of record.files) {
          const { resolved } = yield* fs.inspectPath(path.resolve(cwd, file.path));
          const owner = owners.get(resolved);
          if (owner !== undefined && owner !== key)
            return yield* new ValidationError({
              message: `Multiple registry files target the same path: ${file.path} is already owned by ${owner} (requested by ${key}).`,
            });
          owners.set(resolved, key);
        }
      }
    }
    for (const relative of styles) {
      const { resolved } = yield* fs.inspectPath(path.resolve(cwd, relative));
      if (owners.has(resolved))
        return yield* new ValidationError({
          message:
            "Cannot manage cssVars in " +
            relative +
            ". The entire file is owned by " +
            owners.get(resolved) +
            ".",
        });
    }
  });
