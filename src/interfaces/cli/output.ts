import { Effect } from "effect";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalLabel, terminalText } from "../terminal.js";
import { showInspection, showValidation } from "./checks.js";
import { conflictSummary, showPreview } from "./preview.js";
import { showTrackingPlan } from "./track.js";
import { showRemovalPlan } from "./remove.js";
import type { CommandResult } from "@/domain/models/results.js";
import type { CliOutcome } from "./outcome.js";
import type { AppError } from "@/core/errors.js";
import type { RegpickResult, ResourceConflict } from "@/sdk/results.generated.js";
import { commandResult, failureResult } from "../result.js";
import type { CommandIntent } from "@/domain/models/intent.js";

export function writeJson(result: RegpickResult) {
  process.stdout.write(JSON.stringify(result) + "\n");
}

export function writeJsonError(error: AppError) {
  writeJson(failureResult(error));
}

function failureMessage(outcome: Extract<CliOutcome, { code: 1 }>, blocked: boolean): string {
  switch (outcome.reason) {
    case "candidate_untracked":
      return "The candidate could not be assessed without tracked components.";
    case "typecheck_failed":
      return "The proposed project has TypeScript errors.";
    case "typecheck_incomplete":
      return "TypeScript check incomplete. " + outcome.detail;
    case "unverified_originals":
      return "Could not verify every original. Supply the installation commit and matching registry files.";
    case "registry_issues":
      return `Found ${countLabel(outcome.count, "registry issue")}. Review the entries above.`;
    case "project_issues":
      return `Found ${countLabel(outcome.count, "project issue")}. Review the entries above.`;
    case "updates_available": {
      const available = `Updates available for ${countLabel(outcome.count, "component")}.`;
      return blocked ? available : `${available} Review update --diff before applying changes.`;
    }
  }
}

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

const showResult = Effect.fnUntraced(function* (result: CommandResult, explain: boolean) {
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
        yield* prompt.log(`${entry.name}  ${countLabel(entry.bytes, "byte")}  ${entry.modifiedAt}`);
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
    case "track":
    case "remove":
      yield* (yield* PromptPort).info("Preview only. No project files will be changed.");
      if (result.command === "track") return yield* showTrackingPlan(result);
      return yield* showRemovalPlan(result);
    case "validate":
      return yield* showValidation(result);
    case "list": {
      const prompt = yield* PromptPort;
      yield* prompt.success(`Registry loaded (${countLabel(result.components.length, "item")})`);
      for (const item of result.components)
        yield* prompt.info(`- ${terminalLabel(item.name)} [${terminalLabel(item.type)}]`);
      return;
    }
    case "doctor":
    case "status":
      return yield* showInspection(result);
    case "add":
    case "update":
      return yield* showPreview(result, explain);
    default:
      return result satisfies never;
  }
});

export const presentCommand = (
  intent: CommandIntent,
  result: CommandResult | void,
  outcome: CliOutcome,
) =>
  Effect.gen(function* () {
    if (result && "json" in intent.flags && intent.flags.json) {
      writeJson(commandResult(result));
      return;
    }
    const prompt = yield* PromptPort;
    if (!result) return yield* prompt.outro("Done.");
    yield* showResult(result, intent.command === "update" && !!intent.flags.explain);
    if (result.command === "conflicts")
      return yield* prompt.outro("Initial review only. No changes applied.");
    const summary = result.command === "update" ? conflictSummary(result) : undefined;
    if (outcome.code === 1) {
      const failure = failureMessage(outcome, !!summary);
      console.error(terminalText(`[ValidationError] ${failure}${summary ? " " + summary : ""}`));
      return;
    }
    if (summary) {
      yield* prompt.warn(summary);
      return yield* prompt.outro("Preview complete. No changes applied.");
    }
    yield* prompt.outro("Done.");
  });
