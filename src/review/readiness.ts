import type { RevisionApproval } from "./approval.js";
import { evaluateSummaries, type ReviewProject, type ReleaseReport } from "./evaluate.js";
import { revisionIndex } from "./revisions.js";
import { type CandidateSummary, empty, compared } from "./artifacts.js";
import { type ReadinessSummary, readSummary } from "./evidence.js";

export type ReadinessBlocker =
  | "candidate"
  | "doctor"
  | "bases"
  | "types"
  | "plugins"
  | "drift"
  | "conflict"
  | "missing_base"
  | "dependencies"
  | "external"
  | "approval"
  | "failed";
export type ReadinessDecision = "current" | "ready" | "blocked" | "incomplete";
export type ReadinessRow = {
  readonly project: string;
  readonly owner: string;
  readonly profile: string | undefined;
  readonly status: CandidateSummary["outcome"];
  readonly decision: ReadinessDecision;
  readonly blockers: ReadinessBlocker[];
  readonly counts: ReleaseReport["rows"][number]["counts"];
  readonly bases: ReadinessSummary["bases"];
  readonly typecheck: ReadinessSummary["typecheck"];
  readonly doctor: CandidateSummary["doctor"]["status"];
  readonly differentPluginIds: string[];
  readonly pluginCount: number | null;
};

export type ReadinessEvaluation = {
  ok: boolean;
  candidate: string;
  total: number;
  current: number;
  ready: number;
  blocked: number;
  incomplete: number;
  rows: ReadinessRow[];
};

/** Readiness for review, never a write approval. The caller supplies the full trusted roster. */
export function evaluateReadiness(
  roster: readonly ReviewProject[],
  expectedCandidate: string,
  options: { readonly approval?: RevisionApproval } = {},
): ReadinessEvaluation {
  if (typeof expectedCandidate !== "string") throw new Error("Expected a candidate SHA-256.");
  return assessRoster(
    roster.map(({ project, owner, profile, summary }) => ({
      project,
      owner,
      profile,
      summary: readSummary(summary),
    })),
    expectedCandidate,
    options,
  );
}

// The CLI checks each artifact while it can still report its roster position.
export type CheckedProject = Omit<ReviewProject, "summary"> & {
  summary: ReadinessSummary | undefined;
};
export function assessRoster(
  roster: readonly CheckedProject[],
  expectedCandidate: string,
  options: { readonly approval?: RevisionApproval } = {},
): ReadinessEvaluation {
  const missing = empty("not_checked");
  const release = evaluateSummaries(
    roster.map(({ project, owner, profile, summary }) => ({
      project,
      owner,
      profile,
      summary: summary?.candidate ?? missing,
    })),
    expectedCandidate,
    { requireExternalRevisions: true, approval: options.approval },
  );
  // The v4 decoder has validated plugin hashes and uniqueness once per project.
  const groups = new Map<string | undefined, ReturnType<typeof revisionIndex>>();
  for (const [i, row] of release.rows.entries()) {
    const report = roster[i].summary?.provenance;
    if (!report || !compared(row.status)) continue;
    const index = groups.get(row.profile) ?? revisionIndex();
    for (const { id, revision } of report.plugins) index.add(id, revision);
    groups.set(row.profile, index);
  }
  const totals = { current: 0, ready: 0, blocked: 0, incomplete: 0 };
  const rows = release.rows.map((row, i) => {
    const report = roster[i].summary;
    const { project, owner, profile, status, counts } = row;
    const bases = report?.bases ?? "not_checked";
    const typecheck = report?.typecheck ?? "not_checked";
    const plugins = compared(status) ? report?.provenance?.plugins : undefined;
    const differentPluginIds = (plugins ?? [])
      .map((p) => p.id)
      .filter((id) => groups.get(profile)?.different.has(id))
      .sort();
    const blockers: ReadinessBlocker[] = [];
    let blocked = false;
    function flag(reason: ReadinessBlocker, definite = true) {
      blockers.push(reason);
      blocked ||= definite;
    }
    if (status === "dependency_conflict") flag("dependencies");
    else if (status === "failed") flag("failed");
    else if (!compared(status)) flag("candidate", false);
    else if (status === "conflict" || status === "missing_base") flag(status);
    if (row.health?.status !== "ok")
      flag("doctor", !!row.health && row.health.status !== "not_checked");
    if (bases !== "ready") flag("bases", bases === "not_ready");
    if (
      !compared(status) ||
      (status === "current"
        ? typecheck !== "no_changes"
        : typecheck !== "passed" || !counts.writes || counts.packages)
    )
      flag("types", typecheck === "failed");
    if (!plugins) flag("plugins", false);
    if (differentPluginIds.length) flag("drift");
    if (row.external?.problems.length) flag("external");
    if (row.approval?.length) flag("approval");
    const decision: ReadinessDecision = blocked
      ? "blocked"
      : blockers.length
        ? "incomplete"
        : status === "current"
          ? "current"
          : "ready";
    totals[decision]++;
    return {
      project,
      owner,
      profile,
      status,
      decision,
      blockers,
      counts,
      bases,
      typecheck,
      doctor: row.health?.status ?? "not_checked",
      differentPluginIds,
      pluginCount: plugins?.length ?? null,
    } as const;
  });
  return {
    ok: rows.length > 0 && !totals.blocked && !totals.incomplete,
    candidate: expectedCandidate,
    total: rows.length,
    ...totals,
    rows,
  };
}
