// Compile this unchanged against both the published and candidate packages.
// Run both consumers on the candidate CLI's default JSON results.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createRegpick,
  defineConfig,
  openProject,
  type RegpickConfigInput,
  type RegpickFailure,
  type RegpickResult,
  type UpdatePlan,
  type UpdateReference,
} from "regpick";
import { openWriter, type ProjectReceipt, type WriteConsent } from "regpick/write";
import { defineResource, defineSource, defineTransform } from "regpick/plugin";
import { summarizeUpdate, type ReviewSummary } from "regpick/review";

// Require the other 0.44 names as well. ESM also checks the value exports at load time.
export type {
  AddPlan,
  AddRequest,
  FileAnswer,
  FileQuestion,
  PackageExecution,
  PlanOptions,
  PluginConfig,
  Project,
  ProjectDraft,
  ProjectPlan,
  ProjectReference,
  ProjectRequest,
  RegpickClient,
  RegpickConfig,
  RegpickOptions,
  RegpickPlugin,
  RegpickResponse,
  RemovalPlanOptions,
  RemovePlan,
  RemoveRequest,
  TrackPlan,
  TrackRequest,
  TrackingPlanOptions,
  TransformContext,
  UpdateDraft,
  UpdatePlanOptions,
  UpdateRequest,
} from "regpick";
export type { UpdateReceipt, Writer } from "regpick/write";
export type {
  FileTransform,
  ResourceClaim,
  ResourceDefinition,
  ResourceInput,
  SourceContext,
  SourcePlugin,
  TransformInput,
} from "regpick/plugin";
export {
  type CandidateSummary,
  type ProjectSummary,
  type ReleasePolicy,
  type ReleaseReport,
  type ReviewProject,
  type RevisionApproval,
  type RevisionFinding,
  evaluateRelease,
  renderMarkdown,
  reviewTable,
  summarizeCandidate,
  summarizeProject,
} from "regpick/review";

const config: RegpickConfigInput = defineConfig({
  install: { jsonTargets: ["tokens.json"], overwritePolicy: "skip" },
  plugins: [
    defineSource({
      name: "catalog",
      version: "1",
      scheme: "acme",
      load: (id, ctx) => ctx.getText(id),
    }),
    defineTransform({ name: "banner", version: "1", transform: ({ content }) => content }),
    defineResource({
      name: "acme:size",
      version: "1",
      resolve: ({ value }) => [
        { kind: "json-property", path: "tokens.json", pointer: "/size", value },
      ],
    }),
  ],
});
assert.equal(config.plugins?.length, 3);

// Check write types without granting a real write in this consumer.
async function apply(ref: UpdateReference): Promise<ProjectReceipt> {
  const consent: WriteConsent = { project: true, packages: "deny" };
  return openWriter({ offline: true }).apply(ref, consent);
}
const reader = openProject({ offline: true });
const plan: UpdatePlan = await reader.plan({ kind: "update" }, { diff: true });
assert.equal(plan.status, "ready");
const acceptsRef: Parameters<typeof apply>[0] = plan.ref;
assert.equal(acceptsRef.planId, plan.view.planId);
const client = createRegpick({ offline: true });
const result = await client.planUpdate();
assert.equal(result.status, "updates_available");
const error = await client.planUpdate({ components: [] });
function checkFailure(failure: RegpickFailure) {
  assert.equal(failure.error.code, "ValidationError");
  assert.ok(failure.error.message);
}
assert.equal(error.status, "error");
checkFailure(error);

const results: RegpickResult[] = JSON.parse(readFileSync(0, "utf8"));
const summaries: ReviewSummary[] = results.map((value) => {
  assert.equal(value.schemaVersion, 1);
  if (value.status === "error") checkFailure(value);
  return summarizeUpdate(value);
});
assert.deepEqual(
  summaries.map((s) => s.outcome),
  ["current", "ready", "failed"],
);
