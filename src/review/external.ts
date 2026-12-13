import type { UpdateScope } from "../domain/models/results.js";

// Only candidate-scoped digests leave the consumer. null records an explicit
// exclusion, never equality with another project's installed revision.
export type SharedRevision = { readonly id: string; readonly revision: string | null };

export function consistentExternals(
  entries: readonly SharedRevision[],
  scope: UpdateScope | undefined,
) {
  if (!scope || scope.registries < 1) return false;
  const seen = new Set<string>();
  let resolved = 0;
  for (const { id, revision } of entries) {
    if (seen.has(id)) return false;
    seen.add(id);
    if (revision !== null) resolved++;
  }
  // The checked scope includes at least one candidate component and one
  // component per other registry. Retained items were never fetched.
  return (
    resolved < scope.components &&
    (resolved === 0
      ? scope.registries === 1
      : scope.registries > 1 && scope.registries <= resolved + 1)
  );
}

// Projects may install different subsets of a catalog. Compare only the
// individual dependencies they actually share, using the full digests.
export function compareRevisions(groups: readonly (readonly SharedRevision[])[]) {
  const versions = new Map<string, string>();
  const shared = new Set<string>();
  const different = new Set<string>();
  let retained = 0;
  for (const entries of groups) {
    for (const { id, revision } of entries) {
      if (revision === null) {
        retained++;
        continue;
      }
      const first = versions.get(id);
      if (first === undefined) versions.set(id, revision);
      else {
        shared.add(id);
        if (first !== revision) different.add(id);
      }
    }
  }
  return {
    counts: { shared: shared.size, different: different.size, retained },
    differentIds: [...different].sort(),
    problems(entries: readonly SharedRevision[]) {
      return entries
        .filter((entry) => entry.revision === null || different.has(entry.id))
        .map(({ id, revision }) => ({ id, revision }));
    },
  };
}
