import { Effect } from "effect";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { explainOrigins, registryLabel } from "./explain.js";
import { countLabel, terminalField, terminalLabel } from "../terminal.js";
import type {
  CssVariableChange,
  JsonPropertyChange,
  PreviewResult,
  UpdateScope,
} from "@/domain/models/results.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { conflictGuidance, describeFile } from "@/workflows/merge.js";

export function conflictSummary(result: Extract<PreviewResult, { command: "update" }>) {
  const blocked = result.components.flatMap((item) =>
    item.files.details.filter((file) => file.action === "conflict"),
  );
  if (!blocked.length) return;
  const missing = blocked.filter((file) => file.mergeIssue === "missing_base").length;
  const bases = missing ? ` Missing verified merge bases for ${countLabel(missing, "file")}.` : "";
  return `Update blocked by ${countLabel(blocked.length, "file conflict")}.${bases} ${conflictGuidance(blocked)}`;
}

export const showNoChanges = (reason: NonNullable<PreviewResult["reason"]>, scope?: UpdateScope) =>
  Effect.flatMap(PromptPort, (prompt) =>
    prompt.info(
      {
        no_components: "No components tracked. No registry updates were checked.",
        no_updates:
          "No updates found." +
          (scope
            ? ` Checked ${countLabel(scope.components, "component")} across ${scope.registries} ${scope.registries === 1 ? "registry" : "registries"}.`
            : "") +
          " Run regpick doctor separately to check the local project.",
        no_selection: "No components selected.",
      }[reason],
    ),
  );

export const showDocumentChanges = Effect.fnUntraced(function* ({
  cssVariables = [],
  jsonProperties = [],
}: {
  cssVariables?: readonly CssVariableChange[];
  jsonProperties?: readonly JsonPropertyChange[];
}) {
  const prompt = yield* PromptPort;
  for (const change of [...cssVariables, ...jsonProperties]) {
    const { action, path, owners, diff } = change;
    const location = "pointer" in change ? change.pointer : change.selector + " " + change.name;
    yield* prompt.log(
      `  ${action.padEnd(14)} ${terminalField(path)} ${terminalField(location)}` +
        (owners.length ? " (" + owners.map(terminalField).join(", ") + ")" : ""),
    );
    if (diff) yield* prompt.log(diff);
  }
});

export const showPreview = Effect.fnUntraced(function* (result: PreviewResult, explain: boolean) {
  const prompt = yield* PromptPort;
  const types = result.typecheck;
  if (types?.status === "no_changes")
    yield* prompt.info("TypeScript check skipped. No changes proposed.");
  if (types?.status === "passed" || types?.status === "failed") {
    yield* prompt.info(
      `TypeScript check ${types.status}. Proposed files checked in memory: ${types.checkedFiles}. Diagnostics: ${types.diagnosticCount}.`,
    );
    for (const d of types.diagnostics)
      yield* prompt.warn(
        (d.file ? terminalField(d.file) + ":" + d.line + ":" + d.column + " " : "") + "TS" + d.code,
      );
  }
  if (explain && result.command === "update" && result.provenance?.length) {
    yield* prompt.log(explainOrigins(result.provenance));
  }
  yield* showDocumentChanges(result);
  for (const file of result.skipped) yield* prompt.log(`skip     ${terminalField(file)}`);
  if (result.command === "update" && result.candidateId) {
    yield* prompt.info("Read-only registry candidate " + result.candidateId);
    for (const dependency of result.externalDependencies ?? []) {
      const label =
        "External " + terminalField(dependency.name) + " [" + dependency.id.slice(0, 12) + "]";
      if (dependency.status === "retained") {
        yield* prompt.warn(label + " kept installed. Registry revision not checked.");
        continue;
      }
      const version = dependency.version
        ? " (version " + JSON.stringify(dependency.version) + ")"
        : "";
      yield* prompt.info(label + " revision " + dependency.revision.slice(0, 12) + version);
    }
  }
  if (result.reason)
    return yield* showNoChanges(
      result.reason,
      result.command === "update" ? result.scope : undefined,
    );
  if (result.command === "update" && result.planId) yield* prompt.info("Plan ID " + result.planId);
  for (const warning of result.warnings)
    yield* prompt.warn(terminalLabel(describeDependency(warning)));
  yield* prompt.info("Preview only. No project files or dependencies will be changed.");
  for (const component of result.components) {
    if (
      explain &&
      !component.files.details.length &&
      !component.portableBases &&
      !component.registryDependencies
    )
      continue;
    const source = explain ? registryLabel(component.source, component.name) : component.source;
    const version =
      component.availableVersion ?? component.currentVersion ?? (explain ? "unknown" : "0.0.0");
    yield* prompt.log(terminalLabel(`${component.name} @ ${version} (${source})`));
    if (component.portableBases)
      yield* prompt.log("  Save verified registry originals in .regpick/bases.");
    if (component.registryDependencies) {
      const { current, planned } = component.registryDependencies;
      const before = current ? current.map(terminalField).join(", ") || "none" : "not recorded";
      yield* prompt.log(
        `  registry dependencies: ${before} -> ${planned.map(terminalField).join(", ") || "none"}`,
      );
    }
    for (const file of component.files.details) {
      yield* prompt.log(
        `  ${file.action.padEnd(10)} ${terminalField(describeFile(file))}${file.action === "untrack" ? " (keep on disk)" : ""}`,
      );
      if (file.diff !== undefined)
        yield* prompt.log(file.diff ?? "Diff too large. Review this file separately.");
      if (file.suggestion) {
        yield* prompt.warn("JSX suggestion for review only. The conflict still blocks writing.");
        yield* prompt.log(file.suggestion.openingTag);
        yield* prompt.warn(file.suggestion.warning);
      }
    }
  }
  for (const name of result.packages.dependencies)
    yield* prompt.log(`  dependency ${terminalField(name)}`);
  for (const name of result.packages.devDependencies)
    yield* prompt.log(`  dev        ${terminalField(name)}`);
});
