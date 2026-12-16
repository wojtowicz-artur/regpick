import { safeLabel } from "./markdown.js";
import type { ReadinessBlocker, ReadinessEvaluation, ReadinessRow } from "./readiness.js";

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
} satisfies Record<ReadinessBlocker, string>;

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
