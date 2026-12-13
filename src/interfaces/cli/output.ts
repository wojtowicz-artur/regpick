import { Effect } from "effect";
import { countLabel } from "../terminal.js";
import { type AppError, ValidationError } from "@/core/errors.js";
import type { RegpickResult } from "@/sdk/results.generated.js";
import { commandResult, failureResult } from "../result.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import type {
  CommandResult,
  InspectionResult,
  PreviewResult,
  RegistryIssue,
  RemovalResult,
  TrackingResult,
} from "@/domain/models/results.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { describeFile } from "@/workflows/merge.js";

export function writeJson(result: RegpickResult) {
  process.stdout.write(JSON.stringify(result) + "\n");
}

export function writeJsonError(error: AppError) {
  writeJson(failureResult(error));
}

function failureMessage(result: CommandResult, check: boolean) {
  if (result.command === "track" && result.status === "unverified")
    return "Could not verify every original. Supply the installation commit and matching registry files.";
  if (result.command === "validate" && result.issues.length)
    return `Found ${countLabel(result.issues.length, "registry issue")}. Review the entries above.`;
  if (result.command === "doctor" && result.issues.length)
    return `Found ${countLabel(result.issues.length, "project issue")}. Review the entries above.`;
  if (check && result.status === "updates_available")
    return `Updates available for ${countLabel(result.components.length, "component")}.`;
}

export const showNoChanges = (reason: NonNullable<PreviewResult["reason"]>) =>
  Effect.flatMap(PromptPort, (prompt) =>
    prompt.info(
      {
        no_components: "No components tracked. No registry updates were checked.",
        no_updates: "No updates found.",
        no_selection: "No components selected.",
      }[reason],
    ),
  );

const showInspection = (result: InspectionResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (!result.components.length)
      yield* prompt.info("No components tracked. Existing files are outside this check.");
    for (const { name, version, source, files } of result.components) {
      yield* prompt.log(
        `${name} @ ${version ?? "unknown"} (${source ?? "missing registry source"})`,
      );
      for (const file of files) {
        if (result.command === "status" || file.status !== "clean")
          yield* prompt.log(`  ${file.status.padEnd(10)} ${file.path}`);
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
        case "missing_package":
          yield* prompt.warn(`Undeclared package in package.json: ${issue.spec}`);
          break;
        case "dependency_conflict":
          yield* prompt.warn(describeDependency(issue));
          break;
        // File states and missing registry sources are visible in the component list.
      }
    }
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
    if (result.command === "doctor" && result.components.length && !result.issues.length)
      yield* prompt.success("Project checks passed.");
  });

const showPreview = (result: PreviewResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const file of result.skipped) yield* prompt.log(`skip     ${file}`);
    if (result.command === "update" && result.candidateId)
      yield* prompt.info("Read-only registry candidate " + result.candidateId);
    if (result.reason) return yield* showNoChanges(result.reason);
    if (result.command === "update" && result.planId)
      yield* prompt.info("Plan ID " + result.planId);
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
    yield* prompt.info("Preview only. No project files or dependencies will be changed.");
    for (const component of result.components) {
      yield* prompt.log(
        `${component.name} @ ${component.availableVersion ?? component.currentVersion ?? "0.0.0"} (${component.source})`,
      );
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
    yield* prompt.info("Comparing against " + (result.commit ?? "working files") + ".");
    for (const component of result.components) {
      yield* prompt.log(component.action + " " + component.name + " (" + component.source + ")");
      for (const file of component.files) {
        yield* prompt.log(
          "  " + file.evidence.padEnd(16) + file.path + " (" + file.local + " locally)",
        );
        if (file.diff !== undefined)
          yield* prompt.log(file.diff ?? "Diff too large. Review this file separately.");
      }
      if (!component.files.length) yield* prompt.warn("No files to verify for this item.");
      const packages = [...component.dependencies, ...component.devDependencies];
      if (packages.length)
        yield* prompt.log("  No package installation for " + packages.join(", "));
    }
    yield* prompt.info(
      "Track saves lock records and " +
        result.bases +
        " merge bases only. Existing code and package declarations stay unchanged.",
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
    yield* prompt.info("Packages and unselected components will stay installed.");
  });

const showResult = (result: CommandResult) =>
  Effect.gen(function* () {
    switch (result.command) {
      case "cache": {
        const prompt = yield* PromptPort;
        for (const entry of result.entries)
          yield* prompt.log(
            `${entry.name}  ${countLabel(entry.bytes, "byte")}  ${entry.modifiedAt}`,
          );
        yield* prompt.info(`Cached entries for this project: ${result.entries.length}`);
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
        if (result.format === "shadcn") {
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
        return yield* showPreview(result);
    }
  });

export const presentCommand = (intent: CommandIntent, result: CommandResult | void) =>
  Effect.gen(function* () {
    if (result) {
      const failure =
        intent.command === "update" &&
        intent.flags.candidate &&
        result.command === "update" &&
        result.reason === "no_components"
          ? "The candidate could not be assessed without tracked components."
          : failureMessage(result, "check" in intent.flags && !!intent.flags.check);
      if ("json" in intent.flags && intent.flags.json) {
        writeJson(commandResult(result));
        return failure ? 1 : 0;
      }
      yield* showResult(result);
      if (failure) return yield* new ValidationError({ message: failure });
    }
    const prompt = yield* PromptPort;
    yield* prompt.outro("Done.");
    return 0;
  });
