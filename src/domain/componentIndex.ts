import { ValidationError } from "@/core/errors.js";
import type { ComponentLockItem, ProjectState } from "./models/state.js";
import { registryId } from "./registrySource.js";

export type InstalledComponents = Map<string, { key: string; record: ComponentLockItem }>;

// Keep the original storage key even when a name occurs in several registries.
// Index once per lockfile instead of scanning the entire project for each item.
export function indexComponents(state: ProjectState, cwd: string) {
  const sources = new Map<string, InstalledComponents>();
  const bySource = (source: string) => {
    const id = registryId(source, cwd);
    let entries = sources.get(id);
    if (!entries) {
      entries = new Map();
      sources.set(id, entries);
    }
    return entries;
  };
  for (const [key, record] of Object.entries(state.components)) {
    if (!record.source) continue;
    const entries = bySource(record.source);
    const name = record.name ?? key;
    const prior = entries.get(name);
    if (prior)
      throw new ValidationError({
        message: `Duplicate component identity in regpick.lock.json at keys ${JSON.stringify(prior.key)} and ${JSON.stringify(key)}. Compare their ownership records with a verified checkpoint before retrying.`,
      });
    entries.set(name, { key, record });
  }
  return bySource;
}
