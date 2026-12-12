import type { ComponentLockItem, RegpickLockfile } from "@/domain/models/state.js";

export function groupBySource(lockfile: RegpickLockfile): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const [name, { source }] of Object.entries(lockfile.components)) {
    if (!source) continue;
    const names = groups.get(source) ?? [];
    names.push(name);
    groups.set(source, names);
  }
  return groups;
}

export function hasFileChanges(
  stored: ComponentLockItem,
  incoming: ComponentLockItem["files"],
): boolean {
  if (!stored.files?.length || stored.files.length !== incoming.length) return true;
  const hashes = new Map(stored.files.map((file) => [file.path, file.hash]));
  return incoming.some(({ path, hash }) => !hash || hashes.get(path) !== hash);
}
