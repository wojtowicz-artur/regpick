import { Effect } from "effect";
import { PromptPort } from "@/interfaces/prompt/port.js";
import type { BaseReport, InspectionResult } from "@/domain/models/inspection.js";
import type { RegistryIssue, ValidationResult } from "@/domain/models/results.js";
import { countLabel, terminalField, terminalLabel } from "../terminal.js";
import { describeDependency } from "@/workflows/dependencies.js";

export const showBases = Effect.fnUntraced(function* (report: BaseReport) {
  const prompt = yield* PromptPort;
  for (const file of report.files ?? []) {
    const head = file.head ? " · HEAD " + file.head : "";
    yield* prompt.log(
      `  ${terminalField(file.path)} · ${report.storage} base ${file.status}${head}`,
    );
    if (file.status === "unknown_hash")
      yield* prompt.warn("  Recover the lock record with the verified installation hash.");
    else if (file.status === "unreadable")
      yield* prompt.warn(
        report.storage === "portable"
          ? "  Check .regpick/bases for redirects or corruption. Restore the verified original."
          : "  Check access permissions on the private Regpick cache.",
      );
    else if (file.status === "missing")
      yield* prompt.warn(
        report.storage === "portable"
          ? "  Restore the matching original in .regpick/bases from a trusted checkout."
          : "  Recover the original cache. If the registry still matches, review regpick update --save-base --diff and then run regpick update --save-base. A newer release cannot restore a previous original.",
      );
  }
});

export const showExtraBases =
  (prompt: typeof PromptPort.Service) =>
  (extra: { total: number; inHead?: number } | undefined) => {
    if (!extra) return Effect.void;
    return prompt.info(
      `Portable base files outside the current lockfile: ${extra.total}. Present in Git HEAD: ${extra.inHead ?? "unknown"}. Other revisions may need them. Review .regpick/bases before committing.`,
    );
  };

export const showInspection = Effect.fnUntraced(function* (result: InspectionResult) {
  const prompt = yield* PromptPort;
  if (!result.components.length)
    yield* prompt.info("No components tracked. Existing files are outside this check.");
  for (const { name, version, source, files, mergeBases } of result.components) {
    yield* prompt.log(
      `${terminalField(name)} @ ${terminalField(version ?? "unknown")} (${terminalField(source ?? "missing registry source")})`,
    );
    for (const file of files) {
      if (result.command === "status" || file.status !== "clean")
        yield* prompt.log(`  ${file.status.padEnd(10)} ${terminalField(file.path)}`);
    }
    if (mergeBases) yield* showBases(mergeBases);
  }
  const report = result.mergeBases;
  if (report) {
    yield* prompt.info(
      `Merge bases verified locally ${report.verified}/${report.total} · portable ${report.portable} · matching HEAD ${report.committed} · skipped ${report.skipped}.`,
    );
    if (report.ready)
      yield* prompt.success("Portable bases and lockfile match Git HEAD " + report.commit + ".");
    else {
      yield* prompt.warn("Portable merge bases are not confirmed for another checkout.");
      if (!report.commit)
        yield* prompt.info("Check Git availability and run again in a repository with a commit.");
      if (report.skipped) yield* prompt.info("Review skipped paths with regpick update --diff.");
      if (result.components.some((c) => c.mergeBases?.storage === "private" && c.mergeBases.total))
        yield* prompt.info(
          "Review regpick update --portable --diff before sharing private originals.",
        );
      if (report.commit && (report.lockfile !== "matches" || report.committed < report.portable))
        yield* prompt.info(
          `Lockfile at HEAD: ${report.lockfile}. Review regpick.lock.json and .regpick/bases together before committing.`,
        );
    }
  }
  for (const issue of result.issues) {
    switch (issue.code) {
      case "pending_operation":
        yield* prompt.warn(
          `${terminalField(issue.path)} present. A write may be active or interrupted. Check again after it completes.`,
        );
        break;
      case "missing_registry_dependency":
        yield* prompt.warn(
          describeMissingDependency(issue.dependency, terminalField(issue.component.name)),
        );
        break;
      case "dependency_cycle":
        yield* prompt.warn(
          `Cyclic registry dependency in ${terminalField(issue.source)}: ${issue.cycle.map(terminalField).join(" -> ")}`,
        );
        break;
      case "missing_portable_base":
      case "invalid_portable_base":
        yield* prompt.warn(
          "Missing or invalid portable base for " +
            terminalField(issue.path) +
            ". Check .regpick/bases in source control.",
        );
        break;
      case "json_property_drift":
        yield* prompt.warn(
          `Changed JSON property ${terminalField(issue.path)} ${terminalField(issue.pointer)} (${issue.owners.map(terminalField).join(", ")}).`,
        );
        break;
      case "css_variable_drift":
        yield* prompt.warn(
          `Changed CSS variable ${terminalField(issue.path)} ${terminalField(issue.selector)} ${terminalField(issue.name)} (${issue.owners.map(terminalField).join(", ")}).`,
        );
        break;
      case "missing_package":
        yield* prompt.warn(`Undeclared package in package.json: ${terminalField(issue.spec)}`);
        break;
      case "dependency_conflict":
        yield* prompt.warn(terminalLabel(describeDependency(issue)));
        break;
      // File states and missing registry sources are visible in the component list.
    }
  }
  if (result.issues.some((issue) => issue.code === "css_variable_drift"))
    yield* prompt.info(
      "Compare the listed CSS declarations with regpick.lock.json. --overwrite leaves local CSS intact.",
    );
  for (const warning of result.warnings)
    yield* prompt.warn(terminalLabel(describeDependency(warning)));
  if (
    result.command === "doctor" &&
    result.components.length &&
    !result.issues.length &&
    (!report || report.ready)
  )
    yield* prompt.success("Project checks passed.");
});

function describeMissingDependency(name: string, component: string) {
  const value = name.trim() ? terminalField(name) : JSON.stringify(name);
  return `Missing registry dependency: ${value} (required by ${component})`;
}

function describeRegistryIssue(issue: RegistryIssue) {
  switch (issue.code) {
    case "missing_import":
    case "ambiguous_import":
    case "invalid_module":
    case "invalid_build":
    case "unsupported_item":
    case "build_conflict": {
      const where = issue.file ? " (" + issue.file + ")" : "";
      const specifier = issue.specifier ? "Import " + JSON.stringify(issue.specifier) + ". " : "";
      const dependents = issue.affected.filter((name) => name !== issue.component);
      const affected = dependents.length ? " Also affects " + dependents.join(", ") + "." : "";
      return issue.component + where + ": " + specifier + issue.message + affected;
    }
    case "schema_violation":
      return issue.path + " " + issue.message;
    case "invalid_name":
      return `Missing component name or title at items[${issue.index}].`;
    case "missing_registry_dependency":
      return describeMissingDependency(issue.dependency, issue.component);
    case "invalid_package":
      return `Invalid dependency specification in ${issue.component}: ${JSON.stringify(issue.spec)}`;
    case "invalid_target":
    case "dependency_cycle":
      return issue.message;
    case "dependency_conflict":
      return describeDependency(issue);
    case "unreadable_file":
      return `Cannot read ${issue.file} for ${issue.component}: ${issue.message}`;
  }
}

export const showValidation = Effect.fnUntraced(function* (result: ValidationResult) {
  const prompt = yield* PromptPort;
  yield* prompt.info(
    `Checked ${terminalField(result.source)} (${countLabel(result.componentCount, "component")}, ${countLabel(result.fileCount, "file")})`,
  );
  for (const issue of result.issues)
    yield* prompt.warn(terminalLabel(describeRegistryIssue(issue)));
  if (result.build) {
    const {
      registry,
      total,
      checked,
      blocked,
      externalDependencies,
      externalImports,
      candidateId,
    } = result.build;
    if (checked < total)
      yield* prompt.info(
        "Selected " + checked + " of " + total + " registry items including dependencies.",
      );
    yield* prompt.info(
      "Standalone checks for " +
        registry +
        ": " +
        (checked - blocked.length) +
        " of " +
        checked +
        " passed in the default src/ layout.",
    );
    if (externalDependencies.length)
      yield* prompt.info(
        "External dependencies not checked: " + externalDependencies.map(terminalField).join(", "),
      );
    for (const ref of externalImports)
      yield* prompt.info(
        "Check external import " +
          JSON.stringify(ref.specifier) +
          " in " +
          terminalField(ref.file) +
          " in a consumer.",
      );
    if (candidateId) yield* prompt.success("Candidate SHA-256: " + candidateId);
  } else if (result.format === "shadcn") {
    yield* prompt.info(
      "Checked the shadcn " +
        result.schema +
        " JSON Schema only. No includes, dependencies or install targets were resolved.",
    );
    if (!result.issues.length) yield* prompt.success("Schema check passed.");
  } else if (!result.issues.length) yield* prompt.success("Registry checks passed.");
});
