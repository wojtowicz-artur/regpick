import { Schema as S } from "effect";
import { inspection, update, updateScope, validationDetails } from "../domain/models/results.js";
import { externalId } from "../domain/external.js";
import { isQualified, namespaceOf } from "../domain/namespaces.js";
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
const digest = /^[a-f0-9]{64}$/;
const fields = {
  outcome: S.Literals(outcomes),
  candidateId: S.NullOr(S.String.check(S.isPattern(digest))),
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
const hash = S.String.check(S.isPattern(digest));
export const candidateSummary = S.Struct({
  ...projectSummary.fields,
  version: S.Literal(3),
  externalDependencies: S.Array(S.Struct({ id: hash, revision: S.NullOr(hash) })),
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
const validInspection = S.is(inspection);
const validUpdate = S.is(update);
const validScope = S.is(updateScope);

function consistentScope(scope: ProjectSummary["scope"], changed: number, current: boolean) {
  if (!scope) return true;
  return (
    Number.isSafeInteger(scope.components) &&
    scope.registries <= scope.components &&
    scope.components >= changed &&
    (scope.registries > 0 || (!current && !scope.components))
  );
}
const validDetails = S.is(validationDetails);
const empty = (outcome: Outcome, candidateId: string | null = null): ReviewSummary => ({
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

/** Accept v1 CLI JSON or the result of client.planUpdate. Never infer success from an exit code. */
export function summarizeUpdate(input: unknown): ReviewSummary {
  if (
    !input ||
    typeof input !== "object" ||
    !("schemaVersion" in input) ||
    input.schemaVersion !== 1
  )
    return empty("not_checked");
  if ("status" in input && input.status === "error") {
    const error = "error" in input ? input.error : null;
    const details = error && typeof error === "object" && "details" in error ? error.details : null;
    if (validDetails(details) && "conflicts" in details && details.conflicts.length)
      return empty("dependency_conflict");
    return empty("failed");
  }
  if (!validUpdate(input)) return empty("not_checked");
  if (input.typecheck?.status === "failed") return empty("failed");
  if (input.typecheck?.status === "incomplete") return empty("not_checked");
  if (input.typecheck?.status === "no_changes" && input.reason !== "no_updates")
    return empty("not_checked");
  if (
    input.typecheck?.status === "passed" &&
    (input.status !== "updates_available" ||
      !input.typecheck.checkedFiles ||
      input.typecheck.diagnosticCount ||
      input.typecheck.diagnostics.length ||
      input.skipped.length ||
      input.packages.dependencies.length ||
      input.packages.devDependencies.length)
  )
    return empty("not_checked");
  if ((input.candidateId && input.planId) || (input.externalDependencies && !input.candidateId))
    return empty("not_checked");
  if (!consistentScope(input.scope, input.components.length, input.reason === "no_updates"))
    return empty("not_checked");
  const candidateId = input.candidateId ?? null;
  if (input.status === "up_to_date") {
    if (
      input.components.length ||
      input.cssVariables?.length ||
      input.jsonProperties?.length ||
      input.skipped.length ||
      input.planId ||
      input.packages.dependencies.length ||
      input.packages.devDependencies.length ||
      input.warnings.length
    )
      return empty("not_checked");
    if (input.reason === "no_components") return empty("untracked");
    if (input.reason === "no_updates") return empty("current", candidateId);
    return empty("not_checked");
  }
  if (!input.components.length || input.reason) return empty("not_checked");
  const files = input.components.flatMap((component) => component.files.details);
  const numberOf = (action: (typeof files)[number]["action"]) =>
    files.filter((file) => file.action === action).length;
  const conflicts = numberOf("conflict");
  const missingBases = files.filter((file) => file.mergeIssue === "missing_base").length;
  const merges = numberOf("merge");
  const documents = new Set(
    [...(input.cssVariables ?? []), ...(input.jsonProperties ?? [])]
      .filter((v) => ["create", "replace", "delete"].includes(v.action))
      .map((v) => v.path),
  );
  return {
    version: 1,
    candidateId,
    components: input.components.length,
    writes: numberOf("create") + numberOf("replace") + merges + documents.size,
    merges,
    conflicts,
    missingBases,
    detached: numberOf("untrack"),
    packages: input.packages.dependencies.length + input.packages.devDependencies.length,
    warnings: input.warnings.length,
    outcome: missingBases ? "missing_base" : conflicts ? "conflict" : merges ? "merge" : "ready",
  };
}

function summarizeDoctor(input: unknown): ProjectSummary["doctor"] {
  const unknown = { status: "not_checked" as const, issues: 0, warnings: 0 };
  if (
    !input ||
    typeof input !== "object" ||
    !("schemaVersion" in input) ||
    input.schemaVersion !== 1
  )
    return unknown;
  if ("status" in input && input.status === "error") return { ...unknown, status: "failed" };
  if (!validInspection(input) || input.command !== "doctor") return unknown;
  const issues = input.issues.length;
  const warnings = input.warnings.length;
  if ((input.status === "ok") !== (issues === 0)) return unknown;
  if (issues) return { status: "issues_found", issues, warnings };
  if (!input.components.length) return { status: "untracked", issues, warnings };
  if (
    input.components.some(
      (component) =>
        !component.source ||
        component.files.some((file) => file.status === "missing" || file.status === "unknown"),
    )
  )
    return unknown;
  return { status: "ok", issues, warnings };
}

/** Combine two v1 CLI results from the same project. Export only status and counts. */
export function summarizeProject(updateResult: unknown, doctorResult: unknown): ProjectSummary {
  const summary = summarizeUpdate(updateResult);
  const scope =
    updateResult && typeof updateResult === "object" && "scope" in updateResult
      ? updateResult.scope
      : undefined;
  return {
    ...summary,
    version: 2,
    doctor: summarizeDoctor(doctorResult),
    ...(summary.outcome !== "not_checked" &&
      validScope(scope) && {
        scope: { components: scope.components, registries: scope.registries },
      }),
  };
}

export function compared(outcome: Outcome) {
  return (
    outcome === "current" ||
    outcome === "ready" ||
    outcome === "merge" ||
    outcome === "conflict" ||
    outcome === "missing_base"
  );
}

/** Redact a candidate preview for comparing the same external items across consumers. */
export function summarizeCandidate(updateResult: unknown, doctorResult: unknown): CandidateSummary {
  const summary = summarizeProject(updateResult, doctorResult);
  const incomplete: CandidateSummary = {
    ...empty(compared(summary.outcome) ? "not_checked" : summary.outcome),
    version: 3,
    doctor: summary.doctor,
    externalDependencies: [],
  };
  if (
    !compared(summary.outcome) ||
    !summary.candidateId ||
    !summary.scope ||
    !validUpdate(updateResult) ||
    !updateResult.externalDependencies
  )
    return incomplete;
  const externalDependencies: SharedRevision[] = [];
  const namespaces = new Set<string>();
  for (const item of updateResult.externalDependencies) {
    if (!isQualified(item.name) || item.id !== externalId(summary.candidateId, item.name))
      return incomplete;
    if (item.status === "resolved") namespaces.add(namespaceOf(item.name)!);
    else if ("revision" in item || "version" in item) return incomplete;
    externalDependencies.push({
      id: item.id,
      revision: item.status === "resolved" ? item.revision : null,
    });
  }
  if (
    namespaces.size + 1 !== summary.scope.registries ||
    !consistentExternals(externalDependencies, summary.scope)
  )
    return incomplete;
  // Do not preserve the ordering of private component names.
  externalDependencies.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...summary, version: 3, externalDependencies };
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
