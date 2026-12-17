import { ValidationError } from "@/core/errors.js";
import type { ValidationDetails } from "./models/resultFields.js";
import type { InstalledComponent, ProjectState } from "./models/state.js";
import { registryId } from "./registrySource.js";

export type InstalledComponents = Map<string, { key: string; record: InstalledComponent }>;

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

// A name without a source cannot be assigned to any one registry. Keep it
// visible to inspection, but never silently add a second owner or delete it.
export function unresolvedOwnership(names: readonly string[]) {
  const unverifiedComponents = names.map((name) => ({ name, source: null }));
  if (!unverifiedComponents.length) return;
  return new ValidationError({
    message: `Missing registry source for ${unverifiedComponents.map(({ name }) => JSON.stringify(name)).join(", ")}. Restore the original ownership records from a verified checkpoint before retrying.`,
    details: { unverifiedComponents } satisfies ValidationDetails,
  });
}
