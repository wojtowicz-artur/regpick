import { RegistryError, ValidationError, type AppError } from "@/core/errors.js";
import type { InstalledComponents } from "./changeSet.js";
import { resolveOutputPathFromPolicy } from "@/domain/pathPolicy.js";
import type {
  AddFlags,
  InstallPlan,
  OverwritePolicy,
  PlannedWrite,
  Registry,
  RegistryItem,
  ResolvedRegpickConfig,
} from "@/domain/models/index.js";
import { Effect } from "effect";

export function hasComponentName(item: RegistryItem) {
  return Boolean(item.name.trim()) && !item.sourceMeta.missingName;
}

export const resolveRegistryDependencies = (
  selectedItems: RegistryItem[],
  allItems: RegistryItem[],
  retained: ReadonlySet<string> = new Set(),
): Effect.Effect<{ resolvedItems: RegistryItem[]; missingDependencies: string[] }, RegistryError> =>
  Effect.gen(function* () {
    const itemsByName = new Map(allItems.map((item) => [item.name, item]));
    const allResolvedItems = new Map<string, RegistryItem>();
    const missingDependencies = new Set<string>();
    const visiting = new Set<string>();

    const resolveItem = (
      current: RegistryItem,
      path: string[],
    ): Effect.Effect<void, RegistryError> =>
      Effect.gen(function* () {
        if (allResolvedItems.has(current.name)) return;

        if (visiting.has(current.name)) {
          const cyclePath = [...path, current.name].join(" -> ");
          return yield* new RegistryError({
            message: `Cyclic registry dependency detected: ${cyclePath}`,
          });
        }

        visiting.add(current.name);
        path.push(current.name);

        if (current.registryDependencies && current.registryDependencies.length > 0) {
          for (const depName of current.registryDependencies) {
            if (allResolvedItems.has(depName) || retained.has(depName)) continue;
            const found = itemsByName.get(depName);
            if (found) {
              yield* resolveItem(found, path);
            } else {
              missingDependencies.add(depName);
            }
          }
        }

        path.pop();
        visiting.delete(current.name);
        allResolvedItems.set(current.name, current);
      });

    for (const item of selectedItems) {
      yield* resolveItem(item, []);
    }

    return {
      resolvedItems: [...allResolvedItems.values()],
      missingDependencies: [...missingDependencies],
    };
  });

// Validation can report several independent findings. An installation must
// reject an incomplete graph before it can record it in the lockfile.
export const resolveInstallItems = (
  roots: RegistryItem[],
  { items, source }: Registry,
  retained?: ReadonlySet<string>,
) =>
  Effect.gen(function* () {
    const { resolvedItems, missingDependencies } = yield* resolveRegistryDependencies(
      roots,
      items,
      retained,
    );
    const invalid = resolvedItems.find((item) => !hasComponentName(item));
    if (invalid)
      return yield* new RegistryError({
        message: `Missing component name or title at items[${items.indexOf(invalid)}] in ${source}.`,
      });
    if (missingDependencies.length) {
      const missing = missingDependencies.map((name) =>
        name.trim() ? name : JSON.stringify(name),
      );
      return yield* new RegistryError({
        message: `Missing registry dependencies in ${source}: ${missing.join(", ")}`,
      });
    }
    return resolvedItems;
  });

export const buildInstallPlan = (
  selectedItems: RegistryItem[],
  cwd: string,
  config: ResolvedRegpickConfig,
): Effect.Effect<InstallPlan, AppError> =>
  Effect.gen(function* () {
    const plannedWrites: PlannedWrite[] = [];
    for (const item of selectedItems) {
      for (const sourceFile of item.files) {
        const target = yield* resolveOutputPathFromPolicy(item, sourceFile, cwd, config);
        plannedWrites.push({ item, sourceFile, ...target });
      }
    }
    return { selectedItems, plannedWrites };
  });

export function resolveOverwritePolicy(
  flags: Pick<AddFlags, "yes" | "overwrite">,
  configured: OverwritePolicy,
): OverwritePolicy {
  if (flags.overwrite || (flags.yes && configured === "prompt")) return "overwrite";
  return configured;
}

export type AddSelection = { roots: RegistryItem[]; installed: InstalledComponents };

export const excludeSkippedWrites = (
  plan: InstallPlan,
  skipped: PlannedWrite[],
  { roots, installed }: AddSelection,
) =>
  Effect.gen(function* () {
    if (!skipped.length) return plan;
    const skippedPaths = new Set(skipped.map((write) => write.absoluteTarget));
    const writes = plan.plannedWrites.filter((write) => !skippedPaths.has(write.absoluteTarget));
    const remaining = new Set(writes.map((write) => write.item.name));
    // Components that only declare packages are still eligible.
    const available = plan.selectedItems.filter(
      (item) => !item.files.length || remaining.has(item.name),
    );
    if (available.length === plan.selectedItems.length)
      return { selectedItems: available, plannedWrites: writes };

    // Recompute the graph from the user's surviving choices. A skipped
    // component may already be installed, in which case its recorded
    // dependencies apply and its new upstream ones are irrelevant.
    const names = new Set(available.map((item) => item.name));
    const retained = new Set([...installed.keys()].filter((name) => !names.has(name)));
    const { resolvedItems, missingDependencies } = yield* resolveRegistryDependencies(
      roots.filter((item) => names.has(item.name)),
      available,
      retained,
    );
    if (missingDependencies.length)
      return yield* new ValidationError({
        message: `Required registry components were skipped and are not installed: ${missingDependencies.join(", ")}. Review their files with --overwrite --diff before retrying.`,
      });
    const included = new Set(resolvedItems.map((item) => item.name));
    return {
      selectedItems: resolvedItems,
      plannedWrites: writes.filter((write) => included.has(write.item.name)),
    };
  });
