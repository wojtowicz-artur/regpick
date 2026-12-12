import type { ComponentChange, FileChange } from "./changeSet.js";

// Registry resolution returns dependencies before their consumers. A skipped
// dependency blocks its consumers, even through unchanged intermediate items.
// Walk back from the remaining roots so orphan dependencies aren't installed.
// Keep unchanged selections in scope for --save-base. Only changed records
// become writes, package requests or rows in the preview.
export function selectUpdateScope(
  candidates: ComponentChange[],
  roots: ComponentChange[],
  skipped: ReadonlySet<ComponentChange> = new Set(),
) {
  const sources = new Map<string, Map<string, ComponentChange>>();
  const dependencies = new Map<ComponentChange, ComponentChange[]>();
  const blocked = new Set(skipped);
  for (const change of candidates) {
    const source = sources.get(change.source) ?? new Map<string, ComponentChange>();
    sources.set(change.source, source);
    source.set(change.item.name, change);
    const required: ComponentChange[] = [];
    for (const name of change.item.registryDependencies ?? []) {
      const dependency = source.get(name);
      // Explicitly excluded, installed dependencies stay at their current version.
      if (!dependency) continue;
      if (blocked.has(dependency)) blocked.add(change);
      required.push(dependency);
    }
    dependencies.set(change, required);
  }
  const included = new Set(roots.filter((root) => !blocked.has(root)));
  for (let i = candidates.length - 1; i >= 0; i--) {
    const change = candidates[i];
    if (!included.has(change)) continue;
    for (const dependency of dependencies.get(change) ?? []) included.add(dependency);
  }
  return candidates.filter((change) => included.has(change));
}

export type ConflictChoice = "local" | "registry";

export function resolveUpdateFiles(
  change: ComponentChange,
  choices: ReadonlyMap<FileChange, ConflictChoice>,
): ComponentChange {
  const untracked = new Set<string>();
  const files = change.files.map((file): FileChange => {
    switch (choices.get(file)) {
      case "local":
        // For managed files, keep the incoming hash as the new comparison
        // base. A pre-existing unmanaged file must never become ours.
        if (!change.previous?.files.some((old) => old.path === file.path)) untracked.add(file.path);
        return { ...file, action: "preserve" };
      case "registry":
        return { ...file, action: file.before.hash === null ? "create" : "replace" };
      default:
        return file;
    }
  });
  const record = {
    ...change.record,
    files: change.record.files.filter((file) => !untracked.has(file.path)),
    skippedPaths: [...(change.record.skippedPaths ?? []), ...untracked],
  };
  return { ...change, files, record };
}
