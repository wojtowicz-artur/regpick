import { Schema as S } from "effect";
import type { InspectionResult } from "../domain/models/inspection.js";
import type { update } from "../domain/models/preview.js";
import { type ProvenanceSummary, provenanceSummary, provenanceFrom } from "./provenance.js";
import {
  type CandidateSummary,
  candidateSummary,
  checkSummaryInvariants,
  compared,
} from "./artifacts.js";
import { readUpdate, readDoctor, candidateFrom } from "./summary.js";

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
function baseStatus(input: InspectionResult | undefined): ReadinessSummary["bases"] {
  if (!input?.mergeBases) return "not_checked";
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
  const paths = new Set<string>();
  for (const component of input.components) {
    for (const { action, path } of component.files.details) {
      if (action !== "create" && action !== "replace" && action !== "merge") continue;
      if (/\.css$/i.test(path)) continue;
      if (!/\.(?:[cm]?ts|tsx)$/i.test(path) || paths.has(path)) return "not_checked";
      paths.add(path);
    }
  }
  if (
    result.diagnosticCount ||
    result.diagnostics.length ||
    !paths.size ||
    result.checkedFiles !== paths.size ||
    input.skipped.length ||
    input.jsonProperties?.some((p) => ["create", "replace", "delete"].includes(p.action))
  )
    return "not_checked";
  return "passed";
}

/** Run locally with a candidate preview (--explain --typecheck) and doctor --bases. */
export function summarizeReadiness(preview: unknown, doctor: unknown): ReadinessSummary {
  const evidence = readUpdate(preview, "separate");
  const health = readDoctor(doctor);
  return {
    version: 4,
    candidate: candidateFrom(evidence, health.summary),
    bases: baseStatus(health.inspection),
    typecheck: evidence.plan ? compilerStatus(evidence.plan) : "not_checked",
    provenance: provenanceFrom(evidence) ?? null,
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
