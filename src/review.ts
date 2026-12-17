import { evaluateRelease, type ReleasePolicy, type ReviewProject } from "./review/evaluate.js";
import { renderMarkdown } from "./review/markdown.js";
import type { RevisionApproval } from "./review/approval.js";
import { evaluateReadiness, type ReadinessEvaluation } from "./review/readiness.js";
import { renderReadinessMarkdown } from "./review/readinessMarkdown.js";

export { summarizeUpdate, summarizeProject, summarizeCandidate } from "./review/summary.js";
export type { ReviewSummary, ProjectSummary, CandidateSummary } from "./review/artifacts.js";
export { evaluateRelease, renderMarkdown };
export type { ReviewProject, ReleasePolicy, ReleaseReport } from "./review/evaluate.js";
export type { RevisionApproval, RevisionFinding } from "./review/approval.js";

/** Pass every expected project, including jobs without an artifact. */
export function reviewTable(
  roster: readonly ReviewProject[],
  expectedCandidate?: string,
  options: ReleasePolicy = {},
) {
  const report = evaluateRelease(roster, expectedCandidate, options);
  return {
    ok: report.ok,
    assessed: report.assessed,
    current: report.current,
    passedDoctor: report.passedDoctor,
    total: report.total,
    markdown: renderMarkdown(report),
    ...(report.external && {
      external: report.external,
      differentExternalIds: report.differentExternalIds,
    }),
  };
}

export {
  pluginId,
  reviewProvenance,
  summarizeProvenance,
  comparePluginVersions,
  type ProvenanceSummary,
} from "./review/provenance.js";

export { summarizeReadiness, type ReadinessSummary } from "./review/evidence.js";

export { evaluateReadiness, renderReadinessMarkdown };
export type {
  ReadinessEvaluation,
  ReadinessRow,
  ReadinessDecision,
  ReadinessBlocker,
} from "./review/readiness.js";
export type ReadinessReport = ReadinessEvaluation & { markdown: string };

/** Compatibility wrapper for consumers that need both the decision and the full table. */
export function reviewReadiness(
  roster: readonly ReviewProject[],
  expectedCandidate: string,
  options: { readonly approval?: RevisionApproval } = {},
): ReadinessReport {
  const report = evaluateReadiness(roster, expectedCandidate, options);
  return { ...report, markdown: renderReadinessMarkdown(report) };
}
