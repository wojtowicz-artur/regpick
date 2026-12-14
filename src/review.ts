import { evaluateRelease, type ReleasePolicy, type ReviewProject } from "./review/evaluate.js";
import { renderMarkdown } from "./review/markdown.js";

export {
  summarizeUpdate,
  summarizeProject,
  summarizeCandidate,
  type ReviewSummary,
  type ProjectSummary,
  type CandidateSummary,
} from "./review/summary.js";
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

export {
  summarizeReadiness,
  reviewReadiness,
  evaluateReadiness,
  renderReadinessMarkdown,
  type ReadinessEvaluation,
  type ReadinessRow,
  type ReadinessDecision,
  type ReadinessBlocker,
  type ReadinessSummary,
  type ReadinessReport,
} from "./review/readiness.js";
