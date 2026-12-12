import { RegistryError, type AppError } from "@/core/errors.js";
import { resolveOutputPathFromPolicy } from "@/domain/pathPolicy.js";
import type {
  AddFlags,
  InstallPlan,
  OverwritePolicy,
  PlannedWrite,
  RegistryItem,
  ResolvedRegpickConfig,
} from "@/domain/models/index.js";
import { Array, Effect } from "effect";

function buildDependencyPlan(selectedItems: RegistryItem[]): InstallPlan["dependencyPlan"] {
  return {
    dependencies: Array.dedupe(
      selectedItems.flatMap((item) => item.dependencies || []).filter(Boolean),
    ),
    devDependencies: Array.dedupe(
      selectedItems.flatMap((item) => item.devDependencies || []).filter(Boolean),
    ),
  };
}

export const resolveRegistryDependencies = (
  selectedItems: RegistryItem[],
  allItems: RegistryItem[],
): Effect.Effect<{ resolvedItems: RegistryItem[]; missingDependencies: string[] }, RegistryError> =>
  Effect.gen(function* () {
    const itemsByName = new Map(allItems.map((item) => [item.name, item]));
    const allResolvedItems = new Map<string, RegistryItem>();
    const missingDependencies: string[] = [];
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
            if (allResolvedItems.has(depName)) continue;
            const found = itemsByName.get(depName);
            if (found) {
              yield* resolveItem(found, path);
            } else {
              missingDependencies.push(depName);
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
      resolvedItems: Array.fromIterable(allResolvedItems.values()),
      missingDependencies: Array.dedupe(missingDependencies.filter(Boolean)),
    };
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
    return { selectedItems, plannedWrites, dependencyPlan: buildDependencyPlan(selectedItems) };
  });

export function resolveOverwritePolicy(
  flags: Pick<AddFlags, "yes" | "overwrite">,
  configured: OverwritePolicy,
): OverwritePolicy {
  if (flags.overwrite || (flags.yes && configured === "prompt")) return "overwrite";
  return configured;
}

export function excludeSkippedWrites(plan: InstallPlan, skipped: PlannedWrite[]): InstallPlan {
  if (skipped.length === 0) return plan;

  const skippedPaths = new Set(skipped.map((write) => write.absoluteTarget));
  const plannedWrites = plan.plannedWrites.filter(
    (write) => !skippedPaths.has(write.absoluteTarget),
  );
  const retained = new Set(plannedWrites.map((write) => write.item.name));
  // A registry item may only declare dependencies, with no files of its own.
  const selectedItems = plan.selectedItems.filter(
    (item) => !item.files.length || retained.has(item.name),
  );
  return { selectedItems, plannedWrites, dependencyPlan: buildDependencyPlan(selectedItems) };
}
