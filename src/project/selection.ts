import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { resolveInstallItems } from "@/domain/addPlan.js";
import { ValidationError, type UserCancelled } from "@/core/errors.js";
import type { AddIntent, RegistryItem } from "@/domain/models/index.js";
import { componentsSource, namespacePattern } from "@/domain/namespaces.js";
import { indexComponents } from "@/domain/changeSet.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { selectItemsFromFlags } from "@/domain/selection.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { RegistryPort } from "@/registry/port.js";

export type ChooseItems = (items: RegistryItem[]) => Effect.Effect<RegistryItem[], UserCancelled>;

export const loadSelection = (intent: AddIntent, choose?: ChooseItems) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const select =
      choose ??
      (() => Effect.fail(new ValidationError({ message: "Specify components to install." })));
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
      const picked = yield* select(index.items);
      if (!picked.length)
        return { source, items: [], roots: [], previous, installed: bySource(source) };
      names = picked.map((item) => item.name);
    }
    const manifest = yield* registry.loadManifest(source, {
      names,
      previous: (name) => shadcn.get(name)?.record,
    });
    const requested = manifest.roots && new Set(manifest.roots);
    const available = requested
      ? manifest.items.filter((item) => requested.has(item.name))
      : manifest.items;
    const explicit = requested ? available : yield* selectItemsFromFlags(available, intent.flags);
    const selection = explicit ?? (yield* select(available));
    const items = yield* resolveInstallItems(selection, manifest);
    return {
      source: manifest.source,
      items,
      roots: selection,
      previous,
      installed: bySource(manifest.source),
    };
  });
