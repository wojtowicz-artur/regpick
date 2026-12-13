import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { PluginError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { InstallPlan } from "@/domain/models/plan.js";
import type { InstalledComponents, PreparedFile, Snapshot } from "@/domain/changeSet.js";
import { shadcnVariants, type ShadcnTransform } from "@/domain/namespaces.js";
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
          const variants = sourceFile[shadcnVariants];
          let shadcnTransform: ShadcnTransform | undefined = previous
            ? previous.shadcnTransform
            : variants?.builtIn
              ? { cn: "declared" }
              : undefined;
          let content = yield* registry.loadFileContent(sourceFile, item);
          if (variants?.legacy !== undefined && !shadcnTransform?.cn) content = variants.legacy;
          if (aliases)
            content = yield* Effect.try({
              try: () => aliases.applyAliases(content, config, relativeTarget),
              catch: (cause) =>
                new ValidationError({
                  message: `Cannot rewrite imports in ${relativeTarget}: ${String(cause)}`,
                  cause,
                }),
            });

          // Some shadcn batches retain a leading directive even with rsc: false.
          // Replay the recorded decision per path. Only an exact Git blob can
          // select the alternate form, never a local edit or the order of a batch.
          let needsInstallationCommit = false;
          if (variants?.directive) {
            const retained = variants.directive + content;
            if (shadcnTransform?.useClient === "keep") content = retained;
            else if (!previous && allowVariants && before.hash !== null) {
              const hash = computeHash(retained);
              if (before.installationHash === hash) {
                content = retained;
                shadcnTransform = { ...shadcnTransform, useClient: "keep" };
              } else if (before.installationHash === undefined && before.hash === hash)
                needsInstallationCommit = true;
            }
          }
          return { content, before, shadcnTransform, needsInstallationCommit };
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
    const transforms = config.plugins.filter((plugin) => plugin.type === "transform");
    // A project plugin can depend on the complete input and have side effects.
    // Never run it speculatively on multiple variants.
    const files = yield* hydrateFiles(plan, installed, snapshots, !transforms.length);
    const filesByItem = new Map<string, PreparedFile[]>();
    for (const [index, { item, relativeTarget, absoluteTarget }] of plan.plannedWrites.entries()) {
      const file = files[index];
      let content = file.content;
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
      const records = filesByItem.get(item.name) ?? [];
      records.push({
        id: absoluteTarget,
        path: relativeTarget,
        hash: computeHash(content),
        content,
        before: file.before,
        ...(file.shadcnTransform && { shadcnTransform: file.shadcnTransform }),
        ...(file.needsInstallationCommit && { needsInstallationCommit: true }),
      });
      filesByItem.set(item.name, records);
    }
    return filesByItem;
  });
