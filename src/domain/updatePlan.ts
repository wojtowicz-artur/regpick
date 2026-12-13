import { Effect } from "effect";
import { RegistryError, ValidationError } from "@/core/errors.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import type { ComponentLockItem, RegpickLockfile } from "@/domain/models/state.js";
import { componentsSource, installedNameMatches, namespacePattern } from "./namespaces.js";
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
      const scope = namespacePattern.test(registry) && !Object.hasOwn(sources, registry);
      entries = entries.filter(([key, record]) =>
        scope
          ? record.source === componentsSource && (record.name ?? key).startsWith(registry + "/")
          : record.source && ids.has(registryId(record.source, cwd)),
      );
      if (!entries.length)
        return yield* new ValidationError({
          message: `No installed components from registry: ${registry}.`,
        });
    }
    const names = new Map<string, number>();
    const count = (name: string) => names.set(name, (names.get(name) ?? 0) + 1);
    for (const [key, record] of entries) {
      const name = record.name ?? key;
      count(name);
      if (record.source === componentsSource && name.includes("/")) count(name.split("/")[1]);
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
    const selected = [];
    for (const entry of entries) {
      const [key, record] = entry;
      const name = record.name ?? key;
      const matches = (selection: string) => installedNameMatches(record.source, name, selection);
      const included = components.some(matches);
      const excluded = exclude.some(matches);
      if (included && excluded)
        return yield* new ValidationError({
          message: "Cannot both update and exclude: " + name + ".",
        });
      if ((!components.length || included) && !excluded) selected.push(entry);
    }
    return selected;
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
