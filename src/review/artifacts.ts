import { Schema as S } from "effect";
import { updateScope } from "../domain/models/preview.js";
import { sha256 } from "../domain/models/resultFields.js";
import { consistentExternals, type SharedRevision } from "./external.js";

// Artifacts are intentionally smaller than CLI results. No names, paths,
// source code, package specs, URLs or server-supplied messages cross projects.
const outcomes = [
  "current",
  "ready",
  "merge",
  "conflict",
  "missing_base",
  "dependency_conflict",
  "untracked",
  "failed",
  "not_checked",
  "wrong_candidate",
] as const;
const count = S.Int.check(
  S.isGreaterThanOrEqualTo(0),
  S.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const fields = {
  outcome: S.Literals(outcomes),
  candidateId: S.NullOr(sha256),
  components: count,
  writes: count,
  merges: count,
  conflicts: count,
  missingBases: count,
  detached: count,
  packages: count,
  warnings: count,
};
const doctor = S.Struct({
  status: S.Literals(["ok", "issues_found", "untracked", "not_checked", "failed"]),
  issues: count,
  warnings: count,
});
const updateSummary = S.Struct({ version: S.Literal(1), ...fields });
// A v1 collector must reject v2 instead of silently ignoring a failed doctor.
const projectSummary = S.Struct({
  version: S.Literal(2),
  ...fields,
  doctor,
  scope: S.optionalKey(updateScope),
});
// Opt in to v3 when collecting a candidate across projects. Older collectors
// reject this version rather than treating unchecked revisions as equivalent.
export const candidateSummary = S.Struct({
  ...projectSummary.fields,
  version: S.Literal(3),
  externalDependencies: S.Array(S.Struct({ id: sha256, revision: S.NullOr(sha256) })),
});
export type Outcome = (typeof outcomes)[number];

export type ReviewSummary = {
  readonly version: 1;
  readonly outcome: Outcome;
  readonly candidateId: string | null;
  readonly components: number;
  readonly writes: number;
  readonly merges: number;
  readonly conflicts: number;
  readonly missingBases: number;
  readonly detached: number;
  readonly packages: number;
  readonly warnings: number;
};

export type ProjectSummary = Omit<ReviewSummary, "version"> & {
  readonly version: 2;
  readonly scope?: { readonly components: number; readonly registries: number };
  readonly doctor: {
    readonly status: "ok" | "issues_found" | "untracked" | "not_checked" | "failed";
    readonly issues: number;
    readonly warnings: number;
  };
};
export type CandidateSummary = Omit<ProjectSummary, "version"> & {
  readonly version: 3;
  readonly externalDependencies: readonly SharedRevision[];
};
export type Summary = ReviewSummary | ProjectSummary | CandidateSummary;
const isSummary = S.is(S.Union([updateSummary, projectSummary, candidateSummary]));
export function consistentScope(scope: ProjectSummary["scope"], changed: number, current: boolean) {
  if (!scope) return true;
  return (
    Number.isSafeInteger(scope.components) &&
    scope.registries <= scope.components &&
    scope.components >= changed &&
    (scope.registries > 0 || (!current && !scope.components))
  );
}

export const empty = (outcome: Outcome, candidateId: string | null = null): ReviewSummary => ({
  version: 1,
  outcome,
  candidateId,
  components: 0,
  writes: 0,
  merges: 0,
  conflicts: 0,
  missingBases: 0,
  detached: 0,
  packages: 0,
  warnings: 0,
});

export function compared(outcome: Outcome) {
  return (
    outcome === "current" ||
    outcome === "ready" ||
    outcome === "merge" ||
    outcome === "conflict" ||
    outcome === "missing_base"
  );
}

export function checked(input: unknown): Summary {
  return isSummary(input) ? checkSummaryInvariants(input) : empty("not_checked");
}

// Both the standalone and nested v4 schemas have already checked the shape.
export function checkSummaryInvariants(input: Summary): Summary {
  if (input.version === 1 && "doctor" in input) return empty("not_checked");
  if (input.version !== 3 && "externalDependencies" in input) return empty("not_checked");
  if (
    input.version === 3 &&
    (compared(input.outcome)
      ? !input.candidateId || !consistentExternals(input.externalDependencies, input.scope)
      : input.externalDependencies.length || input.candidateId)
  )
    return empty("not_checked");
  if (
    input.version !== 1 &&
    !consistentScope(input.scope, input.components, input.outcome === "current")
  )
    return empty("not_checked");
  if (input.version !== 1 && (input.doctor.status === "issues_found") !== input.doctor.issues > 0)
    return empty("not_checked");
  if (
    input.outcome === "current" &&
    (input.components ||
      input.writes ||
      input.conflicts ||
      input.merges ||
      input.missingBases ||
      input.detached ||
      input.packages ||
      input.warnings)
  )
    return empty("not_checked");
  if (input.missingBases > input.conflicts || input.merges > input.writes)
    return empty("not_checked");
  return input;
}
