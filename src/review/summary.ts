import { Schema as S } from "effect";
import { inspection, type InspectionResult } from "../domain/models/inspection.js";
import { update, updateScope } from "../domain/models/preview.js";
import { validationDetails } from "../domain/models/resultFields.js";
import { countPreviewFiles } from "../domain/previewFiles.js";
import { externalId } from "../domain/external.js";
import { isQualified, namespaceOf } from "../domain/namespaces.js";
import { consistentExternals, type SharedRevision } from "./external.js";
import {
  compared,
  consistentScope,
  empty,
  type CandidateSummary,
  type ProjectSummary,
  type ReviewSummary,
} from "./artifacts.js";

const validInspection = S.is(inspection);
const validUpdate = S.is(update);
const validScope = S.is(updateScope);
const validDetails = S.is(validationDetails);
type Update = typeof update.Type;
export type UpdateEvidence = { summary: ReviewSummary; plan?: Update };
type DoctorEvidence = { summary: ProjectSummary["doctor"]; inspection?: InspectionResult };

function versioned(input: unknown): input is { schemaVersion: 1 } {
  return (
    !!input && typeof input === "object" && "schemaVersion" in input && input.schemaVersion === 1
  );
}

// Validate each incoming result once per call. Keep the original data so an
// unexpected revision on a retained dependency remains visible to the checks.
export function readUpdate(
  input: unknown,
  compiler: "combined" | "separate" = "combined",
): UpdateEvidence {
  if (!versioned(input)) return { summary: empty("not_checked") };
  if ("status" in input && input.status === "error") {
    const error = "error" in input ? input.error : null;
    const details = error && typeof error === "object" && "details" in error ? error.details : null;
    const conflict = validDetails(details) && "conflicts" in details && details.conflicts.length;
    return { summary: empty(conflict ? "dependency_conflict" : "failed") };
  }
  if (!validUpdate(input)) return { summary: empty("not_checked") };
  return { plan: input, summary: summarizePlan(input, compiler) };
}

function summarizePlan(input: Update, compiler: "combined" | "separate"): ReviewSummary {
  // Versions 1–3 fold compiler failures into the update outcome. Version 4
  // reports them independently so a failed check cannot hide file conflicts.
  const typecheck = compiler === "combined" ? input.typecheck : undefined;
  if (typecheck?.status === "failed") return empty("failed");
  if (typecheck?.status === "incomplete") return empty("not_checked");
  if (typecheck?.status === "no_changes" && input.reason !== "no_updates")
    return empty("not_checked");
  if (
    typecheck?.status === "passed" &&
    (input.status !== "updates_available" ||
      !typecheck.checkedFiles ||
      typecheck.diagnosticCount ||
      typecheck.diagnostics.length ||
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
  let writes = 0,
    merges = 0,
    conflicts = 0,
    missingBases = 0,
    detached = 0;
  for (const { files } of input.components) {
    const counts = countPreviewFiles(files.details);
    if (
      files.created !== counts.created ||
      files.modified !== counts.modified ||
      files.conflicts !== counts.conflicts
    )
      return empty("not_checked");
    writes += counts.created + counts.modified;
    merges += counts.merges;
    conflicts += counts.conflicts;
    missingBases += counts.missingBases;
    detached += counts.detached;
  }
  const documents = new Set(
    [...(input.cssVariables ?? []), ...(input.jsonProperties ?? [])]
      .filter((v) => ["create", "replace", "delete"].includes(v.action))
      .map((v) => v.path),
  );
  return {
    version: 1,
    candidateId,
    components: input.components.length,
    writes: writes + documents.size,
    merges,
    conflicts,
    missingBases,
    detached,
    packages: input.packages.dependencies.length + input.packages.devDependencies.length,
    warnings: input.warnings.length,
    outcome: missingBases ? "missing_base" : conflicts ? "conflict" : merges ? "merge" : "ready",
  };
}

export function readDoctor(input: unknown): DoctorEvidence {
  const unknown = { status: "not_checked" as const, issues: 0, warnings: 0 };
  if (!versioned(input)) return { summary: unknown };
  if ("status" in input && input.status === "error")
    return { summary: { ...unknown, status: "failed" } };
  if (!validInspection(input) || input.command !== "doctor") return { summary: unknown };
  const issues = input.issues.length;
  const warnings = input.warnings.length;
  if ((input.status === "ok") !== (issues === 0)) return { summary: unknown };
  if (issues) return { summary: { status: "issues_found", issues, warnings }, inspection: input };
  if (!input.components.length) return { summary: { status: "untracked", issues, warnings } };
  if (
    input.components.some(
      (component) =>
        !component.source ||
        component.files.some((file) => file.status === "missing" || file.status === "unknown"),
    )
  )
    return { summary: unknown };
  return { summary: { status: "ok", issues, warnings }, inspection: input };
}

/** Accept v1 CLI JSON or the result of client.planUpdate. */
export function summarizeUpdate(input: unknown): ReviewSummary {
  return readUpdate(input).summary;
}

function projectSummary(
  summary: ReviewSummary,
  doctor: ProjectSummary["doctor"],
  scope: ProjectSummary["scope"],
): ProjectSummary {
  return {
    ...summary,
    version: 2,
    doctor,
    ...(summary.outcome !== "not_checked" &&
      scope && { scope: { components: scope.components, registries: scope.registries } }),
  };
}

/** Combine two v1 CLI results from the same project. Export only status and counts. */
export function summarizeProject(updateResult: unknown, doctorResult: unknown): ProjectSummary {
  const { summary, plan } = readUpdate(updateResult);
  const scope =
    plan?.scope ??
    (updateResult &&
    typeof updateResult === "object" &&
    "scope" in updateResult &&
    validScope(updateResult.scope)
      ? updateResult.scope
      : undefined);
  return projectSummary(summary, readDoctor(doctorResult).summary, scope);
}

/** Redact a candidate preview for comparing the same external items across consumers. */
export function summarizeCandidate(updateResult: unknown, doctorResult: unknown): CandidateSummary {
  return candidateFrom(readUpdate(updateResult), readDoctor(doctorResult).summary);
}

export function candidateFrom(
  { summary: result, plan }: UpdateEvidence,
  doctor: ProjectSummary["doctor"],
): CandidateSummary {
  const summary = projectSummary(result, doctor, plan?.scope);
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
    !plan?.externalDependencies
  )
    return incomplete;
  const externalDependencies: SharedRevision[] = [];
  const namespaces = new Set<string>();
  for (const item of plan.externalDependencies) {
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
