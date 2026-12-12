import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import {
  excludeSkippedWrites,
  resolveOverwritePolicy,
  resolveRegistryDependencies,
} from "@/domain/addPlan.js";
import type { AddFlags, AddIntent, InstallPlan, ResolvedPlan } from "@/domain/models/index.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { selectItemsFromFlags } from "@/domain/selection.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { resolvePackageManager } from "@/shell/packageManagers/resolver.js";

export const loadSelection = (intent: AddIntent) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const prompt = yield* PromptPort;
    const config = yield* ConfigTag;
    const source = resolveRegistrySource(intent.source, config.registry.sources);
    const manifest = yield* registry.loadManifest(source);
    const explicit = yield* selectItemsFromFlags(manifest.items, intent);
    const selection = explicit ?? (yield* prompt.selectItems(manifest.items, intent));
    const { resolvedItems, missingDependencies } = yield* resolveRegistryDependencies(
      selection,
      manifest.items,
    );
    if (missingDependencies.length) {
      yield* prompt.warn(`Missing registry dependencies: ${missingDependencies.join(", ")}`);
    }
    return { source: manifest.source, items: resolvedItems };
  });

export const approveInstallation = (plan: InstallPlan, flags: AddFlags) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const config = yield* ConfigTag;
    const prompt = yield* PromptPort;
    const conflicts = yield* Effect.filter(plan.plannedWrites, (write) =>
      fs.pathExists(write.absoluteTarget),
    );
    const policy = resolveOverwritePolicy(flags, config.install.overwritePolicy);
    const { skipped } = yield* prompt.resolveConflicts(conflicts, policy);
    const approved = excludeSkippedWrites(plan, skipped);
    if (!flags.yes && approved.plannedWrites.length) yield* prompt.confirmInstall(approved);

    const { dependencies, devDependencies } = approved.dependencyPlan;
    let shouldInstallDeps = false;
    if (dependencies.length || devDependencies.length) {
      if (flags.yes) {
        shouldInstallDeps = true;
      } else {
        const manager = yield* resolvePackageManager(
          flags.cwd,
          config.install.packageManager,
          { fs },
          config,
        );
        shouldInstallDeps = yield* prompt.confirmDependencyInstall(
          dependencies,
          devDependencies,
          manager,
        );
      }
    }
    return { ...approved, skipped, shouldInstallDeps } satisfies ResolvedPlan;
  });
