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
import { approveDependencies } from "../dependencies.js";

export const loadSelection = (intent: AddIntent) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const prompt = yield* PromptPort;
    const config = yield* ConfigTag;
    const source = resolveRegistrySource(intent.source, config.registry.sources);
    const manifest = yield* registry.loadManifest(source);
    const explicit = yield* selectItemsFromFlags(manifest.items, intent.flags);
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
    const { skipped } = flags.dryRun
      ? { skipped: policy === "skip" ? conflicts : [] }
      : yield* prompt.resolveConflicts(conflicts, policy);
    if (flags.dryRun)
      for (const file of skipped) yield* prompt.log(`skip     ${file.relativeTarget}`);
    const approved = excludeSkippedWrites(plan, skipped);
    if (!flags.dryRun && !flags.yes && approved.plannedWrites.length)
      yield* prompt.confirmInstall(approved);

    const installCommands = flags.dryRun
      ? []
      : yield* approveDependencies(approved.dependencyPlan, flags);
    return { ...approved, skipped, installCommands } satisfies ResolvedPlan;
  });
