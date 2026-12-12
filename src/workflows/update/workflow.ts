import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import { RegistryError } from "@/core/errors.js";
import { buildInstallPlan, resolveRegistryDependencies } from "@/domain/addPlan.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { RegpickLockfile, UpdateIntent } from "@/domain/models/index.js";
import { groupBySource } from "@/domain/updatePlan.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { applyChanges, prepareChanges } from "../changes.js";
import { approveDependencies } from "../dependencies.js";

const detectUpdates = (lockfile: RegpickLockfile, flags: UpdateIntent["flags"]) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const updates: ComponentChange[] = [];
    for (const [source, keys] of groupBySource(lockfile)) {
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
      const { resolvedItems, missingDependencies } = yield* resolveRegistryDependencies(
        roots,
        manifest.items,
      );
      if (missingDependencies.length)
        return yield* new RegistryError({
          message: `Missing registry dependencies in ${source}: ${missingDependencies.join(", ")}`,
        });
      const plan = yield* buildInstallPlan(resolvedItems, flags.cwd, config);
      const changes = yield* prepareChanges("update", flags, lockfile, source, plan);
      updates.push(...changes.filter((change) => change.changed));
    }
    return updates;
  });

function includeDependencies(updates: ComponentChange[], selected: string[]) {
  const included = new Set<ComponentChange>();
  function visit(change: ComponentChange) {
    if (included.has(change)) return;
    included.add(change);
    for (const dependency of change.item.registryDependencies ?? []) {
      const other = updates.find(
        (candidate) => candidate.source === change.source && candidate.item.name === dependency,
      );
      if (other) visit(other);
    }
  }
  for (const [index, change] of updates.entries())
    if (selected.includes(String(index))) visit(change);
  return updates.filter((change) => included.has(change));
}

export const updateWorkflow = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const lockfile = yield* LockfilePort;
    const previous = yield* lockfile.read(flags.cwd);
    if (!Object.keys(previous.components).length) {
      return yield* prompt.info("No components installed. Nothing to update.");
    }

    const updates = yield* detectUpdates(previous, flags);
    if (!updates.length) return yield* prompt.info("No updates found.");

    let approved = updates;
    if (!flags.dryRun && !flags.all && !flags.yes) {
      const selected = yield* prompt.multiselect({
        message: "Select components to update, including their required dependencies",
        options: updates.map(({ item, source }, i) => ({
          value: String(i),
          label: `${item.name} (${source})`,
        })),
      });
      approved = includeDependencies(updates, selected);
    }
    if (!approved.length) return yield* prompt.info("No updates approved.");
    const commands = flags.dryRun
      ? []
      : yield* approveDependencies(
          {
            dependencies: [...new Set(approved.flatMap((change) => change.packages.dependencies))],
            devDependencies: [
              ...new Set(approved.flatMap((change) => change.packages.devDependencies)),
            ],
          },
          flags,
        );
    yield* applyChanges("update", flags, previous, approved, commands);
    if (flags.dryRun) return;
    yield* prompt.success(`Updated ${approved.length} components.`);
  });
