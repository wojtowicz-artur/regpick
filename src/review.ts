import { Schema as S } from "effect";
import { inspection, update, updateScope, validationDetails } from "./domain/models/results.js";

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
type Outcome = (typeof outcomes)[number];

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
type Summary = ReviewSummary | ProjectSummary;
const isSummary = S.is(S.Union([updateSummary, projectSummary]));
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
  if (!consistentScope(input.scope, input.components.length, input.reason === "no_updates"))
    return empty("not_checked");
  const candidateId = input.candidateId ?? null;
  if (input.status === "up_to_date") {
    if (
      input.components.length ||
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
  return {
    version: 1,
    candidateId,
    components: input.components.length,
    writes: numberOf("create") + numberOf("replace") + merges,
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

export type ReviewProject = {
  readonly project: string;
  readonly owner: string;
  readonly summary?: unknown;
};
const decisions: Record<Outcome, [string, string]> = {
  current: ["Current", "No update needed"],
  ready: ["Update available", "Review the plan"],
  merge: ["Merge available", "Check preserved edits"],
  conflict: ["File conflict", "Resolve local edits"],
  missing_base: ["Missing base", "Restore the verified original"],
  dependency_conflict: ["Package conflict", "Review package requirements"],
  untracked: ["Untracked", "Verify the installation with track"],
  failed: ["Check failed", "Inspect the project check"],
  not_checked: ["Not assessed", "Run the project check"],
  wrong_candidate: ["Different release", "Check the requested candidate"],
};

function safeLabel(value: string) {
  // Code spans suppress mentions and linkification. Exclude pipes, code
  // delimiters, HTML, newlines and invisible direction controls.
  const text = value
    .replace(/[^\p{L}\p{M}\p{N} .@_/-]/gu, " ")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, 90);
  return "`" + (text || "unknown") + "`";
}

function checked(input: unknown): Summary {
  if (!isSummary(input)) return empty("not_checked");
  if (input.version === 1 && "doctor" in input) return empty("not_checked");
  if (
    input.version === 2 &&
    !consistentScope(input.scope, input.components, input.outcome === "current")
  )
    return empty("not_checked");
  if (input.version === 2 && (input.doctor.status === "issues_found") !== input.doctor.issues > 0)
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

function impact(summary: Summary) {
  function countOf(size: number, label: string) {
    return size ? size + " " + label + (size === 1 ? "" : "s") : "";
  }
  return (
    [
      countOf(summary.components, "component"),
      countOf(summary.writes, "write"),
      countOf(summary.merges, "merge"),
      countOf(summary.conflicts, "conflict"),
      countOf(summary.detached, "detached path"),
      countOf(summary.packages, "package"),
      countOf(summary.warnings, "warning"),
    ]
      .filter(Boolean)
      .join(", ") || "None"
  );
}

function doctorLabel(result: ProjectSummary["doctor"] | undefined) {
  if (!result) return "Not assessed";
  const { status, issues, warnings } = result;
  const label = {
    ok: "Passed",
    issues_found: issues + (issues === 1 ? " issue" : " issues"),
    untracked: "Untracked",
    failed: "Check failed",
    not_checked: "Not assessed",
  }[status];
  return label + (warnings ? ", " + warnings + (warnings === 1 ? " warning" : " warnings") : "");
}

/** Pass every expected project, including jobs without an artifact. */
export function reviewTable(
  roster: readonly ReviewProject[],
  expectedCandidate?: string,
  options: { requireDoctor?: boolean } = {},
) {
  if (expectedCandidate !== undefined && !digest.test(expectedCandidate))
    throw new Error("Invalid expected candidate SHA-256.");
  const rows = roster.map((row) => ({ ...row, summary: checked(row.summary) }));
  const ids = new Set(
    rows.flatMap(({ summary }) => (summary.candidateId ? [summary.candidateId] : [])),
  );
  const candidate = expectedCandidate ?? (ids.size === 1 ? [...ids][0] : undefined);
  const names = new Set<string>();
  const requireDoctor = options.requireDoctor || rows.some(({ summary }) => summary.version === 2);
  let passedDoctor = 0,
    passed = 0;
  let current = 0,
    assessed = 0;
  const body: string[] = [];
  for (const { project, owner, summary } of rows) {
    if (!project.trim() || names.has(project))
      throw new Error("Every expected project needs a unique name.");
    names.add(project);
    let status = summary.outcome;
    if (
      status === "current" ||
      status === "merge" ||
      status === "ready" ||
      status === "conflict" ||
      status === "missing_base"
    ) {
      if ((candidate && candidate !== summary.candidateId) || (!candidate && ids.size > 1))
        status = "wrong_candidate";
    }
    const reviewed = !(
      ["not_checked", "wrong_candidate", "failed", "untracked"] as Outcome[]
    ).includes(status);
    if (reviewed) assessed++;
    if (status === "current") current++;
    const health = summary.version === 2 ? summary.doctor : undefined;
    if (health?.status === "ok") passedDoctor++;
    if (status === "current" && (!requireDoctor || health?.status === "ok")) passed++;
    const [label, action] = decisions[status];
    const scope = summary.version === 2 && reviewed ? summary.scope : undefined;
    const upstream = scope
      ? label +
        " (" +
        scope.components +
        (scope.components === 1 ? " component, " : " components, ") +
        scope.registries +
        (scope.registries === 1 ? " registry)" : " registries)")
      : label;
    const counts = reviewed && status !== "dependency_conflict" ? impact(summary) : "Unknown";
    const next =
      requireDoctor && health?.status !== "ok"
        ? status === "current"
          ? "Run regpick doctor"
          : action + " and run regpick doctor"
        : action;
    body.push(
      "| " +
        [
          safeLabel(project),
          safeLabel(owner),
          upstream,
          ...(requireDoctor ? [doctorLabel(health)] : []),
          counts,
          next,
        ].join(" | ") +
        " |",
    );
  }
  const ok = rows.length > 0 && passed === rows.length;
  const markdown = [
    "## Regpick update review",
    "",
    `**${assessed} of ${rows.length} assessed** · ${current} current upstream` +
      (requireDoctor ? ` · ${passedDoctor} passed doctor` : "") +
      ` · ${rows.length - passed} awaiting review`,
    ...(candidate ? ["", "Candidate `" + candidate + "`"] : []),
    "",
    ...(requireDoctor
      ? [
          "| Project | Owner | Upstream | Doctor | Proposed changes | Next step |",
          "| --- | --- | --- | --- | --- | --- |",
        ]
      : [
          "| Project | Owner | Upstream | Proposed changes | Next step |",
          "| --- | --- | --- | --- | --- |",
        ]),
    ...body,
    "",
    requireDoctor
      ? "Doctor checks tracked files, portable bases and package declarations. Run build and runtime tests separately."
      : "This report checks upstream changes only. Run regpick doctor separately for local project issues.",
    "Counts describe proposed changes. A conflict blocks the whole update. Review source diffs in each project.",
    "",
  ].join("\n");
  return { ok, assessed, current, passedDoctor, total: rows.length, markdown };
}
