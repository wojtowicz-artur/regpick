import { Comparator, Range, minVersion, type SemVer } from "semver";

type Branch = readonly Comparator[];

const release = ({ major, minor, patch }: SemVer) => `${major}.${minor}.${patch}`;

// A prerelease is eligible only when *each* branch opts in to its release
// tuple. Joining comparator strings alone would silently widen that set.
function intersectBranches(left: Branch, right: Branch) {
  let lower: Comparator | undefined;
  let upper: Comparator | undefined;
  let exact: Comparator | undefined;
  for (let bound of [...left, ...right]) {
    if (!bound.value) continue; // wildcard
    if (bound.semver.prerelease.length) {
      const version = release(bound.semver);
      const accepts = (branch: Branch) =>
        branch.some((c) => c.value && c.semver.prerelease.length && release(c.semver) === version);
      if (!accepts(left) || !accepts(right)) {
        if (!bound.operator) return;
        bound = new Comparator(bound.operator.startsWith(">") ? `>=${version}` : `<${version}-0`);
      }
    }
    if (bound.operator.startsWith(">")) {
      if (!lower || !bound.test(lower.semver)) lower = bound;
    } else if (bound.operator.startsWith("<")) {
      if (!upper || !bound.test(upper.semver)) upper = bound;
    } else {
      if (exact && !exact.test(bound.semver)) return;
      exact = bound;
    }
  }

  if (exact) {
    if (lower && !lower.test(exact.semver)) return;
    if (upper && !upper.test(exact.semver)) return;
    return new Range(exact.value);
  }
  const range = new Range([lower?.value, upper?.value].filter(Boolean).join(" "));
  if (minVersion(range)) return range;
  // A strict lower bound can leave only prereleases of the next patch.
  if (upper?.semver.prerelease.length && range.test(`${release(upper.semver)}-0`)) return range;
}

// Intersect all alternatives incrementally. Pairwise overlap is insufficient,
// e.g. "1 || 2", "2 || 3" and "1 || 3" have no version in common.
export function intersectRanges(ranges: Range[]): string | undefined {
  let branches = ranges[0].set;
  for (const range of ranges.slice(1)) {
    const next = new Map<string, Branch>();
    for (const left of branches) {
      for (const right of range.set) {
        const common = intersectBranches(left, right);
        if (common) next.set(common.range, common.set[0]);
      }
    }
    if (!next.size) return;
    branches = [...next.values()];
  }
  if (ranges.length === 1) {
    // A syntactically valid range can still describe the empty set.
    return branches.some((branch) => intersectBranches(branch, branch)) ? ranges[0].raw : undefined;
  }
  const common = branches.map((branch) => branch.map((c) => c.value).join(" ") || "*").join(" || ");
  const normalized = new Range(common).range;
  return ranges.find((range) => range.range === normalized)?.raw ?? common;
}
