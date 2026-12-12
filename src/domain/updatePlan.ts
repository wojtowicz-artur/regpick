import { Effect } from "effect";
import { RegistryError, ValidationError } from "@/core/errors.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import type { ComponentLockItem, RegpickLockfile } from "@/domain/models/state.js";
import { registryFilterIds, registryId, resolveRegistrySource } from "./registrySource.js";

// Scope the root selection before contacting any registry. Keep the full
// lockfile for dependency checks, ownership checks and the eventual commit.
export const selectInstalled = (
  lockfile: RegpickLockfile,
  flags: Pick<UpdateIntent["flags"], "cwd" | "registry" | "components" | "exclude">,
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    const { cwd, registry, components = [], exclude = [] } = flags;
    let entries = Object.entries(lockfile.components);
    if (registry) {
      const ids = yield* Effect.try({
        try: () => registryFilterIds(resolveRegistrySource(registry, sources), cwd),
        catch: () => new ValidationError({ message: `Invalid registry: ${registry}.` }),
      });
      entries = entries.filter(
        ([, record]) => record.source && ids.has(registryId(record.source, cwd)),
      );
      if (!entries.length)
        return yield* new ValidationError({
          message: `No installed components from registry: ${registry}.`,
        });
    }
    const names = new Map<string, number>();
    for (const [key, record] of entries) {
      const name = record.name ?? key;
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    const unknown = [...components, ...exclude].filter((name) => !names.has(name));
    if (unknown.length)
      return yield* new ValidationError({
        message: `Unknown installed components: ${unknown.join(", ")}.`,
      });
    const ambiguous = components.filter((name) => (names.get(name) ?? 0) > 1);
    if (ambiguous.length)
      return yield* new ValidationError({
        message: `Multiple registries provide ${ambiguous.join(", ")}. Choose one with --registry.`,
      });
    return entries.filter(([key, record]) => {
      const name = record.name ?? key;
      return (!components.length || components.includes(name)) && !exclude.includes(name);
    });
  });

export const selectUpdateRoots = (
  lockfile: RegpickLockfile,
  flags: UpdateIntent["flags"],
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    const selected = yield* selectInstalled(lockfile, flags, sources);
    const missing = selected.filter(([, record]) => !record.source);
    if (missing.length)
      return yield* new RegistryError({
        message: `Missing registry source for ${missing.map(([key]) => key).join(", ")}. Check the lockfile.`,
      });
    return groupBySource({ ...lockfile, components: Object.fromEntries(selected) }, flags.cwd);
  });

export function groupBySource(lockfile: RegpickLockfile, cwd: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  const sources = new Map<string, string>();
  for (const [name, { source }] of Object.entries(lockfile.components)) {
    if (!source) continue;
    const identity = registryId(source, cwd);
    const first = sources.get(identity) ?? source;
    sources.set(identity, first);
    const names = groups.get(first) ?? [];
    names.push(name);
    groups.set(first, names);
  }
  return groups;
}

export function hasFileChanges(
  stored: ComponentLockItem,
  incoming: ComponentLockItem["files"],
): boolean {
  if (stored.files.length !== incoming.length) return true;
  const hashes = new Map(stored.files.map((file) => [file.path, file.hash]));
  return incoming.some(({ path, hash }) => !hash || hashes.get(path) !== hash);
}
