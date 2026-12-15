import { Effect, Result } from "effect";
import path from "node:path";
import { ownershipConflict, resourcePaths } from "@/engine/ownership.js";
import type { ResourceIndex } from "@/domain/resources.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { type AppError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { Snapshot } from "@/domain/changeSet.js";
import { isStatePath, type FileBackup } from "@/domain/models/state.js";
import { isGitMetadata, isProjectRelativePath } from "@/domain/pathPolicy.js";
import type { CheckedWrite, Write } from "@/domain/models/plan.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Bound speculative reads and consume results in input order. A later I/O
// failure must not mask an earlier policy error or change the approval digest.
const batchSize = 8;
function* batches<T>(items: readonly T[]) {
  for (let start = 0; start < items.length; start += batchSize)
    yield items.slice(start, start + batchSize);
}

function readBatch<T, A, E>(items: readonly T[], read: (item: T) => Effect.Effect<A, E>) {
  return Effect.forEach(items, (item) => Effect.result(read(item)), { concurrency: batchSize });
}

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
    for (const batch of batches(targets)) {
      const absolutePaths = batch.map((id) => path.resolve(cwd, id));
      const results = yield* readBatch(absolutePaths, (file) => fs.inspectPath(file));
      for (const [index, id] of batch.entries()) {
        const result = results[index];
        if (Result.isFailure(result)) return yield* result.failure;
        const absolute = absolutePaths[index];
        const { resolved, exists, regular } = result.success;
        const relative = path.relative(cwd, absolute);
        const physical = path.relative(root, resolved);
        const inside = isProjectRelativePath(relative) && isProjectRelativePath(physical);
        if (!inside && !(yield* allowOutside)) {
          return yield* new ValidationError({
            message: `Refusing to access a path outside project: ${absolute}`,
          });
        }
        if (isGitMetadata(relative) || isGitMetadata(physical))
          return yield* new ValidationError({
            message: `Protected Git metadata path: ${absolute}`,
          });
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
    }
    // The full set is known. Siblings share the same already checked ancestors.
    const directories = new Set<string>();
    for (const file of paths) {
      let parent = path.dirname(file);
      while (!directories.has(parent)) {
        const next = path.dirname(parent);
        if (next === parent) break;
        if (paths.has(parent))
          return yield* new ValidationError({
            message: `A file is also required as a directory: ${parent}`,
          });
        directories.add(parent);
        parent = next;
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
    for (const batch of batches(destinations)) {
      const hashes = yield* readBatch(batch, ({ exists, resolved }) =>
        exists
          ? Effect.map(fs.readFile(resolved), (content) => computeHash(content))
          : Effect.succeed(null),
      );
      for (const [index, { id, resolved, inside }] of batch.entries()) {
        const result = hashes[index];
        if (Result.isFailure(result)) return yield* result.failure;
        const hash = result.success;
        snapshots.set(id, { resolved, hash });
        const write = byId.get(id);
        if (!write) continue;
        checked.push({ id: resolved, content: write.content, expectedHash: hash });
        // Only new files inside the project are eligible for automatic removal.
        if (!inside) hasExternalFiles = true;
        // Recovery can start through a different alias of this checkout.
        else if (hash === null) plannedHashes[resolved] = computeHash(write.content);
        else
          backups.push({
            path: path.relative(root, resolved),
            before: hash,
            after: computeHash(write.content),
          });
      }
    }
    return { backups, snapshots, checked, plannedHashes, hasExternalFiles };
  });

// Compare physical destinations, including aliases through a symlinked directory.
// Check both states so a single command cannot silently transfer ownership.
export const checkOwnership = (cwd: string, resources: ResourceIndex) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const locations = new Map<string, string>();
    for (const batch of batches([...resourcePaths(resources)])) {
      const results = yield* readBatch(batch, (relative) =>
        fs.inspectPath(path.resolve(cwd, relative)),
      );
      for (const [index, result] of results.entries()) {
        if (Result.isFailure(result)) return yield* result.failure;
        locations.set(batch[index], result.success.resolved);
      }
    }
    const error = ownershipConflict(resources, locations);
    if (error) return yield* error;
  });
