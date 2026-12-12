import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { PluginError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { InstallPlan } from "@/domain/models/plan.js";
import type { PreparedFile, Snapshot } from "@/domain/changeSet.js";
import { RegistryPort } from "@/registry/port.js";

const hydrateFiles = (plan: InstallPlan) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const aliases = Object.keys(config.resolve.aliases).length
      ? yield* Effect.promise(() => import("@/domain/aliasCore.js"))
      : undefined;
    return yield* Effect.forEach(
      plan.plannedWrites,
      ({ item, sourceFile, relativeTarget }) =>
        Effect.gen(function* () {
          const content = yield* registry.loadFileContent(sourceFile, item);
          if (!aliases) return content;
          return yield* Effect.try({
            try: () => aliases.applyAliases(content, config, relativeTarget),
            catch: (cause) =>
              new ValidationError({
                message: `Cannot rewrite imports in ${relativeTarget}: ${String(cause)}`,
                cause,
              }),
          });
        }),
      { concurrency: 8 },
    );
  });

export const prepareFiles = (
  plan: InstallPlan,
  cwd: string,
  snapshots: ReadonlyMap<string, Snapshot>,
) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const files = yield* hydrateFiles(plan);
    const transforms = config.plugins.filter((plugin) => plugin.type === "transform");
    const filesByItem = new Map<string, PreparedFile[]>();
    for (const [index, { item, relativeTarget, absoluteTarget }] of plan.plannedWrites.entries()) {
      let content = files[index];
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
