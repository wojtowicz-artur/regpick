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
  // A collision in a shortened label must not make two different revisions
  // look identical in the table. The decision always uses the full digest.
  const prefixes = new Map<string, string | null>();
  function remember(digest: string) {
    const prefix = digest.slice(0, 12);
    const previous = prefixes.get(prefix);
    prefixes.set(prefix, previous === undefined || previous === digest ? digest : null);
  }
  function display(digest: string) {
    const prefix = digest.slice(0, 12);
    return prefixes.get(prefix) === digest ? prefix : digest;
  }
  let retained = 0;
  for (const entries of groups) {
    for (const { id, revision } of entries) {
      remember(id);
      if (revision === null) {
        retained++;
        continue;
      }
      remember(revision);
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
    project(entries?: readonly SharedRevision[]) {
      if (!entries) return { text: "Not assessed" };
      if (!entries.length) return { text: "None" };
      const problems = entries.filter(
        (entry) => entry.revision === null || different.has(entry.id),
      );
      const details = problems
        .slice(0, 3)
        .map(
          ({ id, revision }) =>
            "`" +
            display(id) +
            "` " +
            (revision === null ? "retained" : "at `" + display(revision) + "`"),
        );
      if (problems.length > details.length)
        details.push("+" + (problems.length - details.length) + " more");
      const excluded = problems.some((entry) => entry.revision === null);
      const mismatch = problems.some((entry) => entry.revision !== null);
      const action = excluded
        ? mismatch
          ? "Compare revisions and check retained items"
          : "Check retained items"
        : mismatch
          ? "Compare external revisions"
          : undefined;
      return { text: details.join(", ") || entries.length + " checked", action };
    },
  };
}
