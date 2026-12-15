import type { CommandIntent } from "@/domain/models/intent.js";
import type { CommandResult } from "@/domain/models/results.js";

// Completion and multi-project review write their own streams. Neither
// belongs to the public schema for single-project command results.
export type CliResult =
  | CommandResult
  | { command: "completion" }
  | { command: "review"; ok: boolean }
  | void;

export type CliOutcome =
  | { code: 0 }
  | { code: 2 }
  | { code: 1; reason: "candidate_untracked" | "typecheck_failed" | "unverified_originals" }
  | { code: 1; reason: "typecheck_incomplete"; detail: string }
  | { code: 1; reason: "registry_issues" | "project_issues" | "updates_available"; count: number };

// A completed check can have a nonzero exit code and still carry a valid
// result. Request errors follow the separate error path in the CLI entry.
export function commandOutcome(intent: CommandIntent, result: CliResult): CliOutcome {
  const check = "check" in intent.flags && intent.flags.check;
  if (!result) return { code: 0 };
  switch (result.command) {
    case "review":
      return { code: check && !result.ok ? 2 : 0 };
    case "conflicts":
      return { code: check && result.total > 0 ? 2 : 0 };
    case "update":
    case "add":
      if (
        result.command === "update" &&
        intent.command === "update" &&
        intent.flags.candidate &&
        result.reason === "no_components"
      )
        return { code: 1, reason: "candidate_untracked" };
      if (result.typecheck?.status === "failed") return { code: 1, reason: "typecheck_failed" };
      if (result.typecheck?.status === "incomplete")
        return { code: 1, reason: "typecheck_incomplete", detail: result.typecheck.reason };
      if (check && result.status === "updates_available")
        return { code: 1, reason: "updates_available", count: result.components.length };
      break;
    case "track":
      if (result.status === "unverified") return { code: 1, reason: "unverified_originals" };
      break;
    case "validate":
      if (result.issues.length)
        return { code: 1, reason: "registry_issues", count: result.issues.length };
      break;
    case "doctor":
      if (result.issues.length)
        return { code: 1, reason: "project_issues", count: result.issues.length };
      break;
    case "status":
    case "completion":
    case "list":
    case "remove":
    case "cache":
      break;
    default:
      return result satisfies never;
  }
  return { code: 0 };
}
