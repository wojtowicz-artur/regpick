import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import {
  type AddSelection,
  excludeSkippedWrites,
  resolveOverwritePolicy,
  resolveInstallItems,
} from "@/domain/addPlan.js";
import type { AddFlags, AddIntent, InstallPlan } from "@/domain/models/index.js";
import { componentsSource, namespacePattern } from "@/domain/namespaces.js";
import { indexComponents } from "@/domain/changeSet.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { selectItemsFromFlags } from "@/domain/selection.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { inspectInstallTargets } from "../targets.js";

export const loadSelection = (intent: AddIntent) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const prompt = yield* PromptPort;
    const config = yield* ConfigTag;
    const source = resolveRegistrySource(intent.source, config.registry.sources);
    const lock = yield* LockfilePort;
    const previous = yield* lock.read(intent.flags.cwd);
    const bySource = indexComponents(previous.value, intent.flags.cwd);
    const shadcn = bySource(componentsSource);
    let names = intent.flags.components;
    if (namespacePattern.test(source) && !intent.flags.all && !names?.length) {
      // Let the user pick from the lightweight index. A broken or unsupported
      // item must not prevent installing a different one from the same catalog.
      const index = yield* registry.loadManifest(source, { indexOnly: true });
      const picked = yield* prompt.selectItems(index.items, intent);
      if (!picked.length)
        return { source, items: [], roots: [], previous, installed: bySource(source) };
      names = picked.map((item) => item.name);
    }
    const manifest = yield* registry.loadManifest(source, {
      names,
      importsFor: (name) => shadcn.get(name)?.record.shadcnImports,
    });
    const requested = manifest.roots && new Set(manifest.roots);
    const available = requested
      ? manifest.items.filter((item) => requested.has(item.name))
      : manifest.items;
    const explicit = requested ? available : yield* selectItemsFromFlags(available, intent.flags);
    const selection = explicit ?? (yield* prompt.selectItems(available, intent));
    const items = yield* resolveInstallItems(selection, manifest);
    return {
      source: manifest.source,
      items,
      roots: selection,
      previous,
      installed: bySource(manifest.source),
    };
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
    const review = !flags.dryRun && !flags.yes;
    const { skipped } = review
      ? yield* prompt.resolveConflicts(conflicts, policy)
      : { skipped: policy === "skip" ? conflicts : [] };
    const overwrite = policy === "overwrite" || (policy === "prompt" && review);
    const approved = yield* excludeSkippedWrites(plan, skipped, selection);
    if (!flags.dryRun && !flags.yes && approved.plannedWrites.length)
      yield* prompt.confirmInstall(approved);

    return { ...approved, skipped, snapshots, overwrite };
  });
