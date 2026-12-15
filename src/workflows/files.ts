import { InvalidTransformResult, runTransform } from "@/domain/transform.js";
import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { PluginError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { InstallPlan } from "@/domain/models/plan.js";
import type { InstalledComponents, PreparedFile, Snapshot } from "@/domain/changeSet.js";
import { RegistryPort } from "@/registry/port.js";

const hydrateFiles = (
  plan: InstallPlan,
  installed: InstalledComponents,
  snapshots: ReadonlyMap<string, Snapshot>,
  allowVariants: boolean,
) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const aliases = Object.keys(config.resolve.aliases).length
      ? yield* Effect.promise(() => import("@/domain/aliasCore.js"))
      : undefined;
    const tracked = new Map(
      plan.selectedItems.map(({ name }) => [
        name,
        new Map(installed.get(name)?.record.files.map((file) => [file.path, file])),
      ]),
    );
    return yield* Effect.forEach(
      plan.plannedWrites,
      ({ item, sourceFile, relativeTarget, absoluteTarget }) =>
        Effect.gen(function* () {
          const before = snapshots.get(absoluteTarget)!;
          const previous = tracked.get(item.name)?.get(relativeTarget);
          const input = yield* registry.loadFileContent(sourceFile, item);
          return yield* Effect.try({
            try: () =>
              registry.materializeFile(item, {
                sourceFile,
                content: input,
                previous,
                before,
                allowVariants,
                rewrite: (content) =>
                  aliases ? aliases.applyAliases(content, config, relativeTarget) : content,
              }),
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
  installed: InstalledComponents,
) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const transforms = config.plugins.filter(
      (plugin) => plugin.type === "transform" || plugin.type === "file-transform",
    );
    // A project plugin can depend on the complete input and have side effects.
    // Never run it speculatively on multiple variants.
    const files = yield* hydrateFiles(plan, installed, snapshots, !transforms.length);
    const filesByItem = new Map<string, PreparedFile[]>();
    for (const [index, { item, relativeTarget, absoluteTarget }] of plan.plannedWrites.entries()) {
      const file = files[index];
      let content = file.content;
      const applied: NonNullable<PreparedFile["transforms"]>[number][] = [];
      for (const plugin of transforms) {
        const result = yield* Effect.tryPromise({
          try: async () => {
            if (plugin.type === "transform")
              return plugin.transform(content, absoluteTarget, { cwd, config });
            return runTransform(plugin, { content, path: relativeTarget, component: item.name });
          },
          catch: (cause) =>
            new PluginError({
              message:
                plugin.type === "file-transform"
                  ? cause instanceof InvalidTransformResult
                    ? `Plugin ${plugin.name} returned an invalid result for ${relativeTarget}. Expected text or null.`
                    : `Plugin ${plugin.name} transform failed for ${relativeTarget}.`
                  : `Plugin ${plugin.name} transform failed: ${String(cause)}`,
              cause,
            }),
        });
        if (plugin.type === "file-transform")
          applied.push({
            type: plugin.type,
            apiVersion: plugin.apiVersion,
            name: plugin.name,
            version: plugin.version,
            path: relativeTarget,
            changed: result != null && result !== content,
          });
        if (result != null) content = result;
      }
      const records = filesByItem.get(item.name) ?? [];
      records.push({
        ...file,
        ...(applied.length && { transforms: applied }),
        id: absoluteTarget,
        path: relativeTarget,
        hash: computeHash(content),
        content,
      });
      filesByItem.set(item.name, records);
    }
    return filesByItem;
  });
