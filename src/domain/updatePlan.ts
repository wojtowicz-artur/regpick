import { Effect } from "effect";
import { unresolvedOwnership } from "./componentIndex.js";
import { ValidationError } from "@/core/errors.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import type { InstalledComponent, ProjectState } from "@/domain/models/state.js";
import {
  componentsSource,
  installedNameFilter,
  isQualified,
  namespacePattern,
} from "./namespaces.js";
import { registryFilterIds, registryId, resolveRegistrySource } from "./registrySource.js";

// Scope the root selection before contacting any registry. Keep the full
// lockfile for dependency checks, ownership checks and the eventual commit.
export const selectInstalled = (
  lockfile: ProjectState,
  flags: Pick<UpdateIntent["flags"], "cwd" | "registry" | "components" | "exclude">,
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    const { cwd, registry, components = [], exclude = [] } = flags;
    const installed = Object.entries(lockfile.components);
    let entries = installed;
    const scope =
      registry && namespacePattern.test(registry) && !Object.hasOwn(sources, registry)
        ? registry
        : undefined;
    if (registry) {
      const ids = yield* Effect.try({
        try: () => registryFilterIds(resolveRegistrySource(registry, sources), cwd),
        catch: () => new ValidationError({ message: `Invalid registry: ${registry}.` }),
      });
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
    const otherScopes = new Set<string>();
    if (scope && exclude.length) {
      for (const [key, record] of installed) {
        const name = record.name ?? key;
        if (record.source === componentsSource && isQualified(name)) otherScopes.add(name);
      }
    }
    const unknown = [
      ...components.filter((name) => !names.has(name)),
      ...exclude.filter((name) => !names.has(name) && !otherScopes.has(name)),
    ];
    if (unknown.length)
      return yield* new ValidationError({
        message: `Unknown installed components: ${unknown.join(", ")}.`,
      });
    const ambiguous = components.filter((name) => (names.get(name) ?? 0) > 1);
    if (ambiguous.length)
      return yield* new ValidationError({
        message: `Multiple registries provide ${ambiguous.join(", ")}. Choose one with --registry.`,
      });
    const includes = installedNameFilter(components, scope);
    const excludes = installedNameFilter(exclude, scope);
    const selected = [];
    for (const entry of entries) {
      const [key, record] = entry;
      const name = record.name ?? key;
      const included = includes(record.source, name);
      const excluded = excludes(record.source, name);
      if (included && excluded)
        return yield* new ValidationError({
          message: "Cannot both update and exclude: " + name + ".",
        });
      if ((!components.length || included) && !excluded) selected.push(entry);
    }
    // A registry filter cannot disambiguate a record with no source.
    const unknownOwners = installed.filter(([, record]) => !record.source);
    if (unknownOwners.length) {
      const chosen = new Set(selected.map(([key, record]) => record.name ?? key));
      const unresolved = unresolvedOwnership(
        unknownOwners.map(([key, record]) => record.name ?? key).filter((name) => chosen.has(name)),
      );
      if (unresolved) return yield* unresolved;
    }
    return selected;
  });

export const selectUpdateRoots = (
  lockfile: ProjectState,
  flags: UpdateIntent["flags"],
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    const selected = yield* selectInstalled(lockfile, flags, sources);
    return groupBySource({ ...lockfile, components: Object.fromEntries(selected) }, flags.cwd);
  });

export function groupBySource(lockfile: ProjectState, cwd: string): Map<string, string[]> {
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
  stored: InstalledComponent,
  incoming: InstalledComponent["files"],
): boolean {
  if (stored.files.length !== incoming.length) return true;
  const hashes = new Map(stored.files.map((file) => [file.path, file.hash]));
  return incoming.some(({ path, hash }) => !hash || hashes.get(path) !== hash);
}
