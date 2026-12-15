import { Effect } from "effect";
import { explainOrigins, registryLabel } from "./explain.js";
import { countLabel, terminalLabel } from "../terminal.js";
import { isQualified, itemPattern } from "@/domain/namespaces.js";
import { type AppError, ValidationError } from "@/core/errors.js";
import type { RegpickResult, ResourceConflict } from "@/sdk/results.generated.js";
import { commandResult, failureResult } from "../result.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import type {
  BaseReport,
  CommandResult,
  CssVariableChange,
  JsonPropertyChange,
  InspectionResult,
  PreviewResult,
  RegistryIssue,
  RemovalResult,
  TrackingResult,
  UpdateScope,
} from "@/domain/models/results.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { conflictGuidance, describeFile } from "@/workflows/merge.js";

export function writeJson(result: RegpickResult) {
  process.stdout.write(JSON.stringify(result) + "\n");
}

export function writeJsonError(error: AppError) {
  writeJson(failureResult(error));
}

function conflictSummary(result: Extract<PreviewResult, { command: "update" }>) {
  const blocked = result.components.flatMap((item) =>
    item.files.details.filter((file) => file.action === "conflict"),
  );
  if (!blocked.length) return;
  const missing = blocked.filter((file) => file.mergeIssue === "missing_base").length;
  const bases = missing ? ` Missing verified merge bases for ${countLabel(missing, "file")}.` : "";
  return `Update blocked by ${countLabel(blocked.length, "file conflict")}.${bases} ${conflictGuidance(blocked)}`;
}

function failureMessage(result: CommandResult, check: boolean, blocked: boolean) {
  if (result.command === "add" || result.command === "update") {
    if (result.typecheck?.status === "failed") return "The proposed project has TypeScript errors.";
    if (result.typecheck?.status === "incomplete")
      return "TypeScript check incomplete. " + result.typecheck.reason;
  }
  if (result.command === "track" && result.status === "unverified")
    return "Could not verify every original. Supply the installation commit and matching registry files.";
  if (result.command === "validate" && result.issues.length)
    return `Found ${countLabel(result.issues.length, "registry issue")}. Review the entries above.`;
  if (result.command === "doctor" && result.issues.length)
    return `Found ${countLabel(result.issues.length, "project issue")}. Review the entries above.`;
  if (check && result.status === "updates_available") {
    const available = `Updates available for ${countLabel(result.components.length, "component")}.`;
    return blocked ? available : `${available} Review update --diff before applying changes.`;
  }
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

const showBases = (report: BaseReport) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const file of report.files ?? []) {
      const head = file.head ? " · HEAD " + file.head : "";
      yield* prompt.log(
        `  ${terminalLabel(file.path)} · ${report.storage} base ${file.status}${head}`,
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

export const showExtraBases = (extra: { total: number; inHead?: number } | undefined) =>
  Effect.gen(function* () {
    if (!extra) return;
    const prompt = yield* PromptPort;
    yield* prompt.info(
      `Portable base files outside the current lockfile: ${extra.total}. Present in Git HEAD: ${extra.inHead ?? "unknown"}. Other revisions may need them. Review .regpick/bases before committing.`,
    );
  });

const showInspection = (result: InspectionResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (!result.components.length)
      yield* prompt.info("No components tracked. Existing files are outside this check.");
    for (const { name, version, source, files, mergeBases } of result.components) {
      yield* prompt.log(
        `${name} @ ${version ?? "unknown"} (${source ?? "missing registry source"})`,
      );
      for (const file of files) {
        if (result.command === "status" || file.status !== "clean")
          yield* prompt.log(`  ${file.status.padEnd(10)} ${file.path}`);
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
        if (
          result.components.some((c) => c.mergeBases?.storage === "private" && c.mergeBases.total)
        )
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
            `${issue.path} present. A write may be active or interrupted. Check again after it completes.`,
          );
          break;
        case "missing_registry_dependency":
          yield* prompt.warn(describeMissingDependency(issue.dependency, issue.component.name));
          break;
        case "dependency_cycle":
          yield* prompt.warn(
            `Cyclic registry dependency in ${issue.source}: ${issue.cycle.join(" -> ")}`,
          );
          break;
        case "missing_portable_base":
        case "invalid_portable_base":
          yield* prompt.warn(
            "Missing or invalid portable base for " +
              issue.path +
              ". Check .regpick/bases in source control.",
          );
          break;
        case "json_property_drift":
          yield* prompt.warn(
            `Changed JSON property ${issue.path} ${issue.pointer} (${issue.owners.join(", ")}).`,
          );
          break;
        case "css_variable_drift":
          yield* prompt.warn(
            `Changed CSS variable ${issue.path} ${issue.selector} ${issue.name} (${issue.owners.join(", ")}).`,
          );
          break;
        case "missing_package":
          yield* prompt.warn(`Undeclared package in package.json: ${issue.spec}`);
          break;
        case "dependency_conflict":
          yield* prompt.warn(describeDependency(issue));
          break;
        // File states and missing registry sources are visible in the component list.
      }
    }
    if (result.issues.some((issue) => issue.code === "css_variable_drift"))
      yield* prompt.info(
        "Compare the listed CSS declarations with regpick.lock.json. --overwrite leaves local CSS intact.",
      );
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
    if (
      result.command === "doctor" &&
      result.components.length &&
      !result.issues.length &&
      (!report || report.ready)
    )
      yield* prompt.success("Project checks passed.");
  });

export const showDocumentChanges = ({
  cssVariables = [],
  jsonProperties = [],
}: {
  cssVariables?: readonly CssVariableChange[];
  jsonProperties?: readonly JsonPropertyChange[];
}) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const change of [...cssVariables, ...jsonProperties]) {
      const { action, path, owners, diff } = change;
      const location = "pointer" in change ? change.pointer : change.selector + " " + change.name;
      yield* prompt.log(
        `  ${action.padEnd(14)} ${path} ${location}` +
          (owners.length ? " (" + owners.join(", ") + ")" : ""),
      );
      if (diff) yield* prompt.log(diff);
    }
  });

const showPreview = (result: PreviewResult, explain: boolean) =>
  Effect.gen(function* () {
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
          (d.file ? terminalLabel(d.file) + ":" + d.line + ":" + d.column + " " : "") +
            "TS" +
            d.code,
        );
    }
    if (explain && result.command === "update" && result.provenance?.length) {
      yield* prompt.log(explainOrigins(result.provenance));
    }
    yield* showDocumentChanges(result);
    for (const file of result.skipped) yield* prompt.log(`skip     ${file}`);
    if (result.command === "update" && result.candidateId) {
      yield* prompt.info("Read-only registry candidate " + result.candidateId);
      for (const dependency of result.externalDependencies ?? []) {
        const label = "External " + dependency.name + " [" + dependency.id.slice(0, 12) + "]";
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
    if (result.command === "update" && result.planId)
      yield* prompt.info("Plan ID " + result.planId);
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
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
        const before = current ? current.join(", ") || "none" : "not recorded";
        yield* prompt.log(`  registry dependencies: ${before} -> ${planned.join(", ") || "none"}`);
      }
      for (const file of component.files.details) {
        yield* prompt.log(
          `  ${file.action.padEnd(10)} ${describeFile(file)}${file.action === "untrack" ? " (keep on disk)" : ""}`,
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
    for (const name of result.packages.dependencies) yield* prompt.log(`  dependency ${name}`);
    for (const name of result.packages.devDependencies) yield* prompt.log(`  dev        ${name}`);
  });

function describeMissingDependency(name: string, component: string) {
  const value = name.trim() ? name : JSON.stringify(name);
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

export const showTrackingPlan = (result: TrackingResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    yield* showDocumentChanges(result);
    yield* prompt.info("Comparing against " + (result.commit ?? "working files") + ".");
    for (const component of result.components) {
      yield* prompt.log(component.action + " " + component.name + " (" + component.source + ")");
      for (const file of component.files) {
        yield* prompt.log(
          "  " + file.evidence.padEnd(16) + file.path + " (" + file.local + " locally)",
        );
        if (file.evidence === "not_in_commit")
          yield* prompt.warn("  Choose a --from commit that contains this path.");
        else if (file.evidence === "missing")
          yield* prompt.warn("  Restore the missing working file before tracking.");
        else if (file.evidence === "mismatch")
          yield* prompt.warn(
            component.existingBases
              ? "  Review the existing installation with regpick update --diff."
              : result.commit
                ? "  Check the registry version and aliases used at installation."
                : "  Use --from <install-commit> to verify the original before local edits.",
          );
        if (file.needsInstallationCommit)
          yield* prompt.warn(
            '  This file retains "use client" with rsc disabled. Verify it with --from <install-commit>.',
          );
        else if (file.shadcnTransform?.useClient === "keep")
          yield* prompt.log('  Keep the original "use client" directive on updates.');
        if (file.diff !== undefined)
          yield* prompt.log(file.diff ?? "Diff too large. Review this file separately.");
      }
      if (!component.files.length) yield* prompt.warn("No files to verify for this item.");
      if (component.blockReason === "paths_changed")
        yield* prompt.warn(
          "The lock contains skipped or removed paths. Review them with update --diff.",
        );
      const bases = component.existingBases;
      if (bases) {
        if (bases.files) yield* showBases(bases);
        // Only include safe, unambiguous arguments in a copyable command.
        const selection =
          isQualified(component.name) || itemPattern.test(component.name)
            ? " " + component.name
            : "";
        yield* prompt.info(
          `Existing ${bases.storage} bases verified for ${bases.verified}/${bases.total} files. Track leaves them unchanged.`,
        );
        if (bases.unreadable)
          yield* prompt.warn(
            "Some bases could not be read. Check the cache or restore the original portable files.",
          );
        if (bases.storage === "private" && result.bases === "portable")
          yield* prompt.warn(
            "To share these bases, preview regpick update" +
              selection +
              " --portable --diff. Review any upstream changes too.",
          );
        else if (bases.verified < bases.total && !bases.unreadable)
          yield* prompt.warn(
            "Missing merge bases. Review regpick update" +
              selection +
              (bases.storage === "portable" ? " --portable" : " --save-base") +
              " --diff.",
          );
      }
      const packages = [...component.dependencies, ...component.devDependencies];
      if (packages.length)
        yield* prompt.log("  No package installation for " + packages.join(", "));
    }
    if (result.status === "ready")
      yield* prompt.info(
        "Track saves lock records and " +
          result.bases +
          " merge bases only for new components. Existing code and package declarations stay unchanged.",
      );
    if (result.status === "unverified")
      yield* prompt.warn(
        result.commit
          ? "No files will be tracked. Check the installation commit, paths and matching registry version."
          : "No files will be tracked. Review track --diff and use --from <install-commit> for edited files.",
      );
  });

export const showRemovalPlan = (result: RemovalResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const component of result.components) {
      yield* prompt.log(`Remove ${component.name} (${component.source ?? "unknown registry"})`);
      for (const file of component.files)
        yield* prompt.log(`  ${file.action.padEnd(14)} ${file.path}`);
    }
    yield* showDocumentChanges(result);
    yield* prompt.info("Packages and unselected components will stay installed.");
  });

function conflictTarget(item: ResourceConflict) {
  switch (item.kind) {
    case "package":
      return item.name;
    case "file":
      return item.path;
    case "json-property":
      return item.path + " " + item.pointer;
    case "css-variable": {
      const location = item.position ? `:${item.position.line}:${item.position.column}` : "";
      return `${item.path}${location} ${item.selector} ${item.name}`;
    }
  }
}

const showResult = (result: CommandResult, explain: boolean) =>
  Effect.gen(function* () {
    switch (result.command) {
      case "conflicts": {
        const prompt = yield* PromptPort;
        yield* prompt.info(
          `Initial ${result.operation} review: ${countLabel(result.total, "conflict")}`,
        );
        for (const item of result.conflicts) {
          const owners = item.kind === "file" ? item.component : item.owners.join(", ");
          const target = conflictTarget(item);
          yield* prompt.warn(terminalLabel(`${item.kind}  ${target} (${item.reason}, ${owners})`));
        }
        for (const name of result.unverifiedPackages)
          yield* prompt.warn("Unverified package: " + terminalLabel(name));
        return;
      }
      case "cache": {
        const prompt = yield* PromptPort;
        for (const entry of result.entries)
          yield* prompt.log(
            `${entry.name}  ${countLabel(entry.bytes, "byte")}  ${entry.modifiedAt}`,
          );
        yield* prompt.info(`Cached entries for this project: ${result.entries.length}`);
        for (const [prefix, label] of [
          ["base-", "Private originals"],
          ["http-", "HTTP responses"],
        ]) {
          const group = result.entries.filter((entry) => entry.name.startsWith(prefix));
          yield* prompt.info(
            `${label}: ${group.length} (${countLabel(
              group.reduce((sum, entry) => sum + entry.bytes, 0),
              "byte",
            )})`,
          );
        }
        return;
      }
      case "track": {
        yield* (yield* PromptPort).info("Preview only. No project files will be changed.");
        return yield* showTrackingPlan(result);
      }
      case "remove": {
        const prompt = yield* PromptPort;
        yield* prompt.info("Preview only. No project files will be changed.");
        return yield* showRemovalPlan(result);
      }
      case "validate": {
        const prompt = yield* PromptPort;
        yield* prompt.info(
          `Checked ${result.source} (${countLabel(result.componentCount, "component")}, ${countLabel(result.fileCount, "file")})`,
        );
        for (const issue of result.issues) yield* prompt.warn(describeRegistryIssue(issue));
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
              "External dependencies not checked: " + externalDependencies.join(", "),
            );
          for (const ref of externalImports)
            yield* prompt.info(
              "Check external import " +
                JSON.stringify(ref.specifier) +
                " in " +
                ref.file +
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
        return;
      }
      case "list": {
        const prompt = yield* PromptPort;
        yield* prompt.success(`Registry loaded (${countLabel(result.components.length, "item")})`);
        for (const item of result.components) yield* prompt.info(`- ${item.name} [${item.type}]`);
        return;
      }
      case "doctor":
      case "status":
        return yield* showInspection(result);
      case "add":
      case "update":
        return yield* showPreview(result, explain);
    }
  });

export const presentCommand = (intent: CommandIntent, result: CommandResult | void) =>
  Effect.gen(function* () {
    if (result) {
      if (result.command === "conflicts" && intent.command === "conflicts") {
        if (intent.flags.json) writeJson(commandResult(result));
        else {
          yield* showResult(result, false);
          yield* (yield* PromptPort).outro("Initial review only. No changes applied.");
        }
        return intent.flags.check && result.total > 0 ? 2 : 0;
      }
      const summary = result.command === "update" ? conflictSummary(result) : undefined;
      const failure =
        intent.command === "update" &&
        intent.flags.candidate &&
        result.command === "update" &&
        result.reason === "no_components"
          ? "The candidate could not be assessed without tracked components."
          : failureMessage(result, "check" in intent.flags && !!intent.flags.check, !!summary);
      if ("json" in intent.flags && intent.flags.json) {
        writeJson(commandResult(result));
        return failure ? 1 : 0;
      }
      yield* showResult(result, intent.command === "update" && !!intent.flags.explain);
      if (failure)
        return yield* new ValidationError({ message: summary ? failure + " " + summary : failure });
      if (summary) {
        const prompt = yield* PromptPort;
        yield* prompt.warn(summary);
        yield* prompt.outro("Preview complete. No changes applied.");
        return 0;
      }
    }
    const prompt = yield* PromptPort;
    yield* prompt.outro("Done.");
    return 0;
  });
