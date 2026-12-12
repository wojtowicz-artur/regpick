import type { ComponentLockItem, RegpickLockfile, ResolvedPlan } from "@/domain/models/index.js";

export function buildInstallLockfile(
  previous: RegpickLockfile,
  plan: ResolvedPlan,
  source: string,
  filesByItem: ReadonlyMap<string, ComponentLockItem["files"]>,
  installedAt: string,
): RegpickLockfile {
  const components = { ...previous.components };
  const skippedPaths = new Map<string, Set<string>>();
  for (const { item, relativeTarget } of plan.skipped) {
    const skipped = skippedPaths.get(item.name) ?? new Set<string>();
    skipped.add(relativeTarget);
    skippedPaths.set(item.name, skipped);
  }
  for (const item of plan.selectedItems) {
    const files = [...(filesByItem.get(item.name) ?? [])];
    // Preserve the last known hash of skipped files without claiming ownership of local files.
    const skipped = skippedPaths.get(item.name);
    for (const tracked of previous.components[item.name]?.files ?? []) {
      if (skipped?.has(tracked.path)) files.push(tracked);
    }
    components[item.name] = {
      version: item.version ?? "0.0.0",
      installedAt,
      source,
      dependencies: item.dependencies,
      files,
    };
  }
  return { lockfileVersion: 2, components };
}
