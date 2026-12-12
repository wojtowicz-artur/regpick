import { Effect } from "effect";
import { stripVTControlCharacters, styleText } from "node:util";
import { type AppError, type AppErrorKind, ValidationError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import type {
  CommandResult,
  InspectionResult,
  PreviewResult,
  RegistryIssue,
  RemovalResult,
} from "@/domain/models/results.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { describeFile } from "@/workflows/merge.js";

export function writeJson(
  result:
    | CommandResult
    | { status: "error"; error: { code: AppErrorKind; message: string; details?: unknown } }
    | { status: "help"; usage: string },
) {
  process.stdout.write(JSON.stringify({ schemaVersion: 1, ...result }) + "\n");
}

export function writeJsonError(error: AppError) {
  writeJson({
    status: "error",
    error: {
      code: error._tag,
      message: error.message,
      details: error._tag === "ValidationError" ? error.details : undefined,
    },
  });
}

function failureMessage(result: CommandResult, check: boolean) {
  if (result.command === "validate" && result.issues.length)
    return `Found ${result.issues.length} registry issue(s). Review the entries above.`;
  if (result.command === "doctor" && result.issues.length)
    return `Found ${result.issues.length} project issue(s). Review the entries above.`;
  if (check && result.status === "updates_available")
    return `Updates available for ${result.components.length} component(s).`;
}

export const showNoChanges = (reason: NonNullable<PreviewResult["reason"]>) =>
  Effect.flatMap(PromptPort, (prompt) =>
    prompt.info(
      {
        no_components: "No components installed. Nothing to update.",
        no_updates: "No updates found.",
        no_selection: "No components selected.",
      }[reason],
    ),
  );

const showInspection = (result: InspectionResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (!result.components.length) yield* prompt.info("No components installed.");
    for (const { name, version, source, files } of result.components) {
      yield* prompt.log(
        stripVTControlCharacters(
          `${name} @ ${version ?? "unknown"} (${source ?? "missing registry source"})`,
        ),
      );
      for (const file of files) {
        if (result.command === "status" || file.status !== "clean")
          yield* prompt.log(stripVTControlCharacters(`  ${file.status.padEnd(10)} ${file.path}`));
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
          yield* prompt.warn(
            stripVTControlCharacters(
              `Missing registry dependency: ${issue.dependency} (required by ${issue.component.name})`,
            ),
          );
          break;
        case "missing_package":
          yield* prompt.warn(
            stripVTControlCharacters(`Undeclared package in package.json: ${issue.spec}`),
          );
          break;
        case "dependency_conflict":
          yield* prompt.warn(describeDependency(issue));
          break;
        // File states and missing registry sources are visible in the component list.
      }
    }
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
    if (result.command === "doctor" && !result.issues.length)
      yield* prompt.success("Project checks passed.");
  });

const showPreview = (result: PreviewResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const print = (text: string) => prompt.log(stripVTControlCharacters(text));
    for (const file of result.skipped) yield* print(`skip     ${file}`);
    if (result.reason) return yield* showNoChanges(result.reason);
    for (const warning of result.warnings) yield* prompt.warn(describeDependency(warning));
    yield* prompt.info("Preview only. No project files or dependencies will be changed.");
    for (const component of result.components) {
      yield* print(
        `${component.name} @ ${component.availableVersion ?? component.currentVersion ?? "0.0.0"} (${component.source})`,
      );
      for (const file of component.files.details) {
        yield* print(
          `  ${file.action.padEnd(10)} ${describeFile(file)}${file.action === "untrack" ? " (keep on disk)" : ""}`,
        );
        if (file.diff !== undefined)
          yield* print(file.diff ?? "Diff too large. Review this file separately.");
      }
    }
    for (const name of result.packages.dependencies) yield* print(`  dependency ${name}`);
    for (const name of result.packages.devDependencies) yield* print(`  dev        ${name}`);
  });

function describeRegistryIssue(issue: RegistryIssue) {
  switch (issue.code) {
    case "invalid_name":
      return `Missing component name or title at items[${issue.index}].`;
    case "missing_registry_dependency":
      return `Missing registry dependency: ${issue.dependency} (required by ${issue.component})`;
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

export const showRemovalPlan = (result: RemovalResult) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const component of result.components) {
      yield* prompt.log(
        stripVTControlCharacters(
          `Remove ${component.name} (${component.source ?? "unknown registry"})`,
        ),
      );
      for (const file of component.files)
        yield* prompt.log(stripVTControlCharacters(`  ${file.action.padEnd(14)} ${file.path}`));
    }
    yield* prompt.info("Packages and unselected components will stay installed.");
  });

const showResult = (result: CommandResult) =>
  Effect.gen(function* () {
    switch (result.command) {
      case "cache": {
        const prompt = yield* PromptPort;
        for (const entry of result.entries)
          yield* prompt.log(`${entry.name}  ${entry.bytes} bytes  ${entry.modifiedAt}`);
        yield* prompt.info(`Cached entries for this project: ${result.entries.length}`);
        return;
      }
      case "remove": {
        const prompt = yield* PromptPort;
        yield* prompt.info("Preview only. No project files will be changed.");
        return yield* showRemovalPlan(result);
      }
      case "validate": {
        const prompt = yield* PromptPort;
        yield* prompt.info(
          stripVTControlCharacters(
            `Checked ${result.source} (${result.componentCount} components, ${result.fileCount} files)`,
          ),
        );
        for (const issue of result.issues)
          yield* prompt.warn(stripVTControlCharacters(describeRegistryIssue(issue)));
        if (!result.issues.length) yield* prompt.success("Registry checks passed.");
        return;
      }
      case "list": {
        const prompt = yield* PromptPort;
        yield* prompt.success(`Registry loaded (${result.components.length} items)`);
        for (const item of result.components)
          yield* prompt.info(stripVTControlCharacters(`- ${item.name} [${item.type}]`));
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
      const failure = failureMessage(result, "check" in intent.flags && !!intent.flags.check);
      if ("json" in intent.flags && intent.flags.json) {
        writeJson(result);
        return failure ? 1 : 0;
      }
      yield* showResult(result);
      if (failure) return yield* new ValidationError({ message: failure });
    }
    const prompt = yield* PromptPort;
    yield* prompt.outro(styleText("green", "Done."));
    return 0;
  });
