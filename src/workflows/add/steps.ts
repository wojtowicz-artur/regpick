import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import {
  type AddSelection,
  excludeSkippedWrites,
  resolveOverwritePolicy,
  resolveRegistryDependencies,
} from "@/domain/addPlan.js";
import type { AddFlags, AddIntent, InstallPlan } from "@/domain/models/index.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { selectItemsFromFlags } from "@/domain/selection.js";
import { RegistryError } from "@/core/errors.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { inspectInstallTargets } from "../targets.js";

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
      return yield* new RegistryError({
        message: `Missing registry dependencies: ${missingDependencies.join(", ")}`,
      });
    }
    return { source: manifest.source, items: resolvedItems, roots: selection };
  });

export const approveInstallation = (plan: InstallPlan, flags: AddFlags, selection: AddSelection) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const prompt = yield* PromptPort;
    const { snapshots } = yield* inspectInstallTargets(
      flags.cwd,
      plan.plannedWrites.map((write) => write.absoluteTarget),
    );
    const conflicts = plan.plannedWrites.filter(
      (write) => snapshots.get(write.absoluteTarget)?.hash !== null,
    );
    const policy = resolveOverwritePolicy(flags, config.install.overwritePolicy);
    const { skipped } = flags.dryRun
      ? { skipped: policy === "skip" ? conflicts : [] }
      : yield* prompt.resolveConflicts(conflicts, policy);
    const approved = yield* excludeSkippedWrites(plan, skipped, selection);
    if (!flags.dryRun && !flags.yes && approved.plannedWrites.length)
      yield* prompt.confirmInstall(approved);

    return { ...approved, skipped, snapshots };
  });
