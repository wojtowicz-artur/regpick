import { Schema as S } from "effect";
import { inspection, update } from "../domain/models/results.js";
import type { RevisionApproval } from "./approval.js";
import { evaluateSummaries, type ReviewProject, type ReleaseReport } from "./evaluate.js";
import { safeLabel } from "./markdown.js";
import { revisionIndex } from "./revisions.js";
import { type ProvenanceSummary, provenanceSummary, summarizeProvenance } from "./provenance.js";
import {
  type CandidateSummary,
  candidateSummary,
  checked,
  checkSummaryInvariants,
  compared,
  summarizeCandidate,
} from "./summary.js";

// Keep candidate identity, compiler results and plugin revisions in one
// artifact. A legacy collector must never certify a subset of those checks.
const readiness = S.Struct({
  version: S.Literal(4),
  candidate: candidateSummary,
  bases: S.Literals(["ready", "not_ready", "not_checked"]),
  typecheck: S.Literals(["passed", "failed", "incomplete", "no_changes", "not_checked"]),
  provenance: S.NullOr(provenanceSummary),
});
// Keep the runtime schema out of the public declaration bundle.
export type ReadinessSummary = {
  readonly version: 4;
  readonly candidate: CandidateSummary;
  readonly bases: "ready" | "not_ready" | "not_checked";
  readonly typecheck: "passed" | "failed" | "incomplete" | "no_changes" | "not_checked";
  readonly provenance: ProvenanceSummary | null;
};
const valid = S.is(readiness);
const isDoctor = S.is(inspection);
const isUpdate = S.is(update);

function baseStatus(input: unknown): ReadinessSummary["bases"] {
  if (!isDoctor(input) || input.command !== "doctor" || !input.mergeBases) return "not_checked";
  const report = input.mergeBases;
  if (!report.ready) return "not_ready";
  if (
    !report.commit ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(report.commit) ||
    report.lockfile !== "matches" ||
    report.skipped ||
    !report.total ||
    report.total !== report.verified ||
    report.total !== report.portable ||
    report.total !== report.committed
  )
    return "not_checked";
  let total = 0;
  for (const { files, mergeBases: bases } of input.components) {
    if (
      !bases?.files ||
      bases.total !== files.length ||
      bases.verified !== files.length ||
      bases.unreadable ||
      bases.files.length !== files.length ||
      (files.length && bases.storage !== "portable")
    )
      return "not_checked";
    const paths = new Set(files.map((f) => f.path));
    if (
      files.some((f) => f.status === "skipped") ||
      bases.files.some(
        (f) => f.status !== "verified" || f.head !== "matches" || !paths.delete(f.path),
      )
    )
      return "not_checked";
    total += files.length;
  }
  return total === report.total ? "ready" : "not_checked";
}

function compilerStatus(input: typeof update.Type): ReadinessSummary["typecheck"] {
  const result = input.typecheck;
  if (!result) return "not_checked";
  if (result.status !== "passed") return result.status;
  const writes = input.components
    .flatMap((c) => c.files.details)
    .filter((f) => ["create", "replace", "merge"].includes(f.action));
  const types = writes.filter((f) => /\.(?:[cm]?ts|tsx)$/i.test(f.path));
  if (
    result.diagnosticCount ||
    result.diagnostics.length ||
    !types.length ||
    result.checkedFiles !== types.length ||
    input.skipped.length ||
    writes.some((f) => !/\.(?:[cm]?ts|tsx|css)$/i.test(f.path)) ||
    input.jsonProperties?.some((p) => ["create", "replace", "delete"].includes(p.action))
  )
    return "not_checked";
  return "passed";
}

/** Run locally with a candidate preview (--explain --typecheck) and doctor --bases. */
export function summarizeReadiness(preview: unknown, doctor: unknown): ReadinessSummary {
  // The legacy exporter collapses compiler failures into the update outcome.
  // Keep the underlying merge conflicts and the compiler result independently.
  const input =
    isUpdate(preview) && "schemaVersion" in preview && preview.schemaVersion === 1
      ? preview
      : undefined;
  const copy = input ? { ...input } : undefined;
  if (copy) delete copy.typecheck;
  const plan = copy ?? preview;
  const candidate = summarizeCandidate(plan, doctor);
  return {
    version: 4,
    candidate,
    bases: baseStatus(doctor),
    typecheck: input ? compilerStatus(input) : "not_checked",
    provenance: summarizeProvenance(plan) ?? null,
  };
}

export function readSummary(value: unknown): ReadinessSummary | undefined {
  if (!valid(value) || checkSummaryInvariants(value.candidate).version !== 3) return;
  const { candidate: c, provenance } = value;
  if (provenance && new Set(provenance.plugins.map((p) => p.id)).size !== provenance.plugins.length)
    return;
  if (compared(c.outcome) && c.outcome !== "current" && !c.components) return;
  if (
    (c.outcome === "ready" || c.outcome === "merge") &&
    (c.conflicts || c.missingBases || (c.outcome === "merge") !== c.merges > 0)
  )
    return;
  return value;
}

const actions = {
  candidate: "Check candidate and report version",
  doctor: "Run doctor",
  bases: "Check portable originals and HEAD",
  types: "Check TypeScript",
  plugins: "Collect plugin evidence",
  drift: "Align shared plugin versions",
  conflict: "Resolve file conflicts",
  missing_base: "Restore merge bases",
  dependencies: "Resolve dependency conflicts",
  external: "Review external revisions",
  approval: "Review revision approval",
  failed: "Inspect failed check",
} as const;
export type ReadinessBlocker = keyof typeof actions;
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
export type ReadinessReport = ReadinessEvaluation & { markdown: string };

/** Readiness for review, never a write approval. The caller supplies the full trusted roster. */
export function evaluateReadiness(
  roster: readonly ReviewProject[],
  expectedCandidate: string,
  options: { readonly approval?: RevisionApproval } = {},
): ReadinessEvaluation {
  if (typeof expectedCandidate !== "string") throw new Error("Expected a candidate SHA-256.");
  const summaries = roster.map((row) => readSummary(row.summary));
  const missing = checked(undefined);
  const release = evaluateSummaries(
    roster.map(({ project, owner, profile }, i) => ({
      project,
      owner,
      profile,
      summary: summaries[i]?.candidate ?? missing,
    })),
    expectedCandidate,
    { requireExternalRevisions: true, approval: options.approval },
  );
  // The v4 decoder has validated plugin hashes and uniqueness once per project.
  const groups = new Map<string | undefined, ReturnType<typeof revisionIndex>>();
  for (const [i, row] of release.rows.entries()) {
    const report = summaries[i]?.provenance;
    if (!report || !compared(row.status)) continue;
    const index = groups.get(row.profile) ?? revisionIndex();
    for (const { id, revision } of report.plugins) index.add(id, revision);
    groups.set(row.profile, index);
  }
  const totals = { current: 0, ready: 0, blocked: 0, incomplete: 0 };
  const rows = release.rows.map((row, i) => {
    const report = summaries[i];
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

/** Limit display only. When truncated, show blocked and incomplete projects first. */
export function renderReadinessMarkdown(
  report: ReadinessEvaluation,
  options: { readonly maxRows?: number } = {},
) {
  const { candidate: expectedCandidate, current, ready, blocked, incomplete, rows } = report;
  const { maxRows } = options;
  if (maxRows !== undefined && (!Number.isSafeInteger(maxRows) || maxRows < 1))
    throw new Error("maxRows must be a positive safe integer.");
  const visible = maxRows !== undefined && maxRows < rows.length ? prioritize(rows, maxRows) : rows;
  return [
    "## Regpick candidate readiness",
    "",
    "Candidate `" + expectedCandidate + "`",
    "",
    `**${ready} ready for review** · ${current} current · ${blocked} blocked · ${incomplete} incomplete`,
    "",
    "| Project | Owner | Decision | Update | Doctor | Bases | TypeScript | Plugins | Next step |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...visible.map(
      (r) =>
        "| " +
        [
          safeLabel(r.project) + (r.profile ? " · " + safeLabel(r.profile) : ""),
          safeLabel(r.owner),
          r.decision,
          r.status === "ready" ? "changes" : r.status,
          r.doctor,
          r.bases,
          r.typecheck,
          r.differentPluginIds.length
            ? r.differentPluginIds.length + " different"
            : (r.pluginCount ?? "not_checked"),
          r.status === "not_checked" && r.doctor === "not_checked"
            ? "Collect a complete v4 summary"
            : r.blockers.map((b) => actions[b]).join(" · ") ||
              (r.decision === "current" ? "None" : "Review the plan"),
        ].join(" | ") +
        " |",
    ),
    "",
    ...(visible.length < rows.length
      ? [
          `Showing ${visible.length} of ${rows.length} applications. Blocked and incomplete applications appear first. Totals include all applications.`,
          "",
        ]
      : []),
    "Ready means the proposed changes passed the requested checks. Review the diff and run application tests before applying them.",
    "",
  ].join("\n");
}

function prioritize(rows: readonly ReadinessRow[], limit: number) {
  const result: ReadinessRow[] = [];
  for (const urgent of [true, false]) {
    for (const row of rows) {
      if ((row.decision === "blocked" || row.decision === "incomplete") !== urgent) continue;
      result.push(row);
      if (result.length === limit) return result;
    }
  }
  return result;
}

/** Compatibility wrapper for consumers that need both the decision and the full table. */
export function reviewReadiness(
  roster: readonly ReviewProject[],
  expectedCandidate: string,
  options: { readonly approval?: RevisionApproval } = {},
): ReadinessReport {
  const report = evaluateReadiness(roster, expectedCandidate, options);
  return { ...report, markdown: renderReadinessMarkdown(report) };
}
