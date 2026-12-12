import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import { VfsError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { applyAliases } from "@/domain/aliasCore.js";
import type { InstallPlan } from "@/domain/models/plan.js";
import type { PreparedFile } from "@/domain/changeSet.js";
import { inspectTargets } from "./targets.js";
import { VFSPort } from "@/execution/vfs/port.js";
import { RegistryPort } from "@/registry/port.js";

export const hydrateFiles = (plan: InstallPlan) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    return yield* Effect.forEach(
      plan.plannedWrites,
      ({ item, sourceFile, absoluteTarget }) =>
        registry.loadFileContent(sourceFile, item).pipe(
          Effect.map((content) => ({
            id: absoluteTarget,
            content: applyAliases(content, config),
          })),
        ),
      { concurrency: 8 },
    );
  });

export const prepareFiles = (plan: InstallPlan, cwd: string) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const vfs = yield* VFSPort;
    const files = yield* hydrateFiles(plan);
    const transforms = config.plugins.filter((plugin) => plugin.type === "transform");
    const output = yield* vfs.transform(files, transforms, { cwd, config });
    const { snapshots } = yield* inspectTargets(cwd, output);
    const contents = new Map(output.mutations.map(({ id, content }) => [id, content]));
    const filesByItem = new Map<string, PreparedFile[]>();
    for (const { item, relativeTarget, absoluteTarget } of plan.plannedWrites) {
      const content = contents.get(absoluteTarget);
      const before = snapshots.get(absoluteTarget);
      if (content === undefined || !before)
        return yield* new VfsError({ message: `Missing transformed file: ${relativeTarget}` });
      const records = filesByItem.get(item.name) ?? [];
      records.push({
        id: absoluteTarget,
        path: relativeTarget,
        hash: computeHash(content),
        content,
        before,
      });
      filesByItem.set(item.name, records);
    }
    return filesByItem;
  });
