import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import { PluginError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { applyAliases } from "@/domain/aliasCore.js";
import type { InstallPlan } from "@/domain/models/plan.js";
import type { PreparedFile } from "@/domain/changeSet.js";
import { inspectTargets } from "./targets.js";

import { RegistryPort } from "@/registry/port.js";

const hydrateFiles = (plan: InstallPlan) =>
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
    const { snapshots } = yield* inspectTargets(
      cwd,
      plan.plannedWrites.map((write) => write.absoluteTarget),
    );
    const files = yield* hydrateFiles(plan);
    const transforms = config.plugins.filter((plugin) => plugin.type === "transform");
    const filesByItem = new Map<string, PreparedFile[]>();
    for (const [index, { item, relativeTarget, absoluteTarget }] of plan.plannedWrites.entries()) {
      let { content } = files[index];
      for (const plugin of transforms) {
        const result = yield* Effect.tryPromise({
          try: async () => plugin.transform(content, absoluteTarget, { cwd, config }),
          catch: (cause) =>
            new PluginError({
              message: `Plugin ${plugin.name} transform failed: ${String(cause)}`,
              cause,
            }),
        });
        if (result != null) content = result;
      }
      const before = snapshots.get(absoluteTarget)!;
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
