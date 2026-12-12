import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { RegistryError, ValidationError } from "@/core/errors.js";
import { buildInstallPlan, resolveRegistryDependencies } from "@/domain/addPlan.js";
import { type ComponentChange, findComponent } from "@/domain/changeSet.js";
import type { RegpickLockfile, UpdateIntent } from "@/domain/models/index.js";
import { selectUpdateRoots } from "@/domain/updatePlan.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { noChanges, planInstallation, prepareChanges } from "../changes.js";

const detectUpdates = (lockfile: RegpickLockfile, flags: UpdateIntent["flags"]) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const candidates: ComponentChange[] = [];
    const groups = yield* selectUpdateRoots(lockfile, flags, config.registry.sources);
    for (const [source, keys] of groups) {
      const manifest = yield* registry.loadManifest(source);
      const items = new Map(manifest.items.map((item) => [item.name, item]));
      const roots = [];
      for (const key of keys) {
        const name = lockfile.components[key].name ?? key;
        const item = items.get(name);
        if (!item)
          return yield* new RegistryError({
            message: `Cannot update ${name}: missing from ${source}.`,
          });
        roots.push(item);
      }
      // Excluded dependencies can only be satisfied by an existing installation
      // from the same registry. Never silently reinstall an excluded name.
      const retained = new Set(
        flags.exclude?.filter((name) => findComponent(lockfile, flags.cwd, source, name)),
      );
      const { resolvedItems, missingDependencies } = yield* resolveRegistryDependencies(
        roots,
        manifest.items,
        retained,
      );
      const blocked = resolvedItems.find((item) => flags.exclude?.includes(item.name));
      if (blocked)
        return yield* new ValidationError({
          message: `Excluded component ${blocked.name} is required but not installed from ${source}.`,
        });
      if (missingDependencies.length)
        return yield* new RegistryError({
          message: `Missing registry dependencies in ${source}: ${missingDependencies.join(", ")}`,
        });
      const plan = yield* buildInstallPlan(resolvedItems, flags.cwd, config);
      const changes = yield* prepareChanges("update", flags, lockfile, source, plan);
      candidates.push(...changes);
    }
    return candidates;
  });

function includeDependencies(candidates: ComponentChange[], selected: ComponentChange[]) {
  const included = new Set<ComponentChange>();
  function visit(change: ComponentChange) {
    if (included.has(change)) return;
    included.add(change);
    for (const dependency of change.item.registryDependencies ?? []) {
      const other = candidates.find(
        (candidate) => candidate.source === change.source && candidate.item.name === dependency,
      );
      if (other) visit(other);
    }
  }
  for (const change of selected) visit(change);
  return candidates.filter((change) => change.changed && included.has(change));
}

export const planUpdate = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const previous = yield* lockfile.read(flags.cwd);
    const filtered = flags.components?.length || flags.registry || flags.exclude?.length;
    if (!filtered && !Object.keys(previous.components).length) {
      return noChanges("no_components");
    }

    const candidates = yield* detectUpdates(previous, flags);
    const updates = candidates.filter((change) => change.changed);
    if (!updates.length) return noChanges("no_updates");

    let approved = updates;
    if (!filtered && !flags.dryRun && !flags.all && !flags.yes) {
      const prompt = yield* PromptPort;
      const selected = yield* prompt.multiselect({
        message: "Select components to update, including their required dependencies",
        options: updates.map(({ item, source }, i) => ({
          value: String(i),
          label: `${item.name} (${source})`,
        })),
      });
      approved = includeDependencies(
        candidates,
        updates.filter((_, i) => selected.includes(String(i))),
      );
    }
    if (!approved.length) return noChanges("no_selection");
    return yield* planInstallation(flags.cwd, previous, approved);
  });
