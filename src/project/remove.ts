import { registryFilter } from "./registryFilter.js";
import { Effect } from "effect";
import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { RemoveIntent } from "@/domain/models/intent.js";
import type { RemovalFile, RemovalResult } from "@/domain/models/results.js";
import { isStatePath, type ComponentLockItem } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import type { ResourceIndex } from "@/domain/resources.js";
import { selectRemoval } from "@/domain/removePlan.js";
import { removalExecution, type Deletion } from "@/engine/executionPlan.js";
import { planFileRemoval } from "@/engine/resourcePlan.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { documentView, type DocumentPlan } from "@/workflows/documents.js";
import { prepareResources } from "@/workflows/resources.js";

type Selected = [string, ComponentLockItem][];

export const inspectRemoval = (
  cwd: string,
  selected: Selected,
  documents: DocumentPlan[],
  indexed: ResourceIndex["files"],
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const deletions: Deletion[] = [];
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
        else {
          if (target.exists && file.hash)
            snapshot.hash = computeHash(yield* fs.readFile(target.resolved));
          const decision = planFileRemoval(
            indexed,
            file.path,
            key,
            target.exists ? snapshot.hash : null,
          );
          if (decision instanceof ValidationError) return yield* decision;
          action = decision.action;
          if (decision.action === "delete") {
            if (paths.has(target.resolved))
              return yield* new ValidationError({
                message: `Duplicate removal target: ${file.path}`,
              });
            paths.add(target.resolved);
            deletions.push({
              kind: "delete",
              path: relative,
              resolved: target.resolved,
              before: decision.before,
              mode: target.mode,
            });
          }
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
      ...documentView(documents),
    };
    return { result, deletions, root, snapshots };
  });

export const planRemoval = ({ flags }: RemoveIntent, sources: Record<string, string>) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const { value: previous, hash: lockHash } = yield* lockfile.read(flags.cwd);
    const { selected, next: proposed } = yield* selectRemoval(
      previous,
      registryFilter(flags, previous, sources),
      sources,
    );
    const { resources, documents, next } = yield* prepareResources(
      flags.cwd,
      previous,
      proposed,
      "remove",
    );
    const inspection = yield* inspectRemoval(flags.cwd, selected, documents, resources.files);
    const executionPlan = removalExecution(documents, inspection.deletions);
    return { previous, next, selected, inspection, lockHash, documents, resources, executionPlan };
  });

export type Removal = Effect.Success<ReturnType<typeof planRemoval>>;
