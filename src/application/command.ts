import { ConfigTag } from "@/configuration/port.js";
import type { InstallationExecution } from "@/engine/executionPlan.js";
import type { Installation } from "@/workflows/changes.js";
import { applyOperation, cachePrivateOriginals } from "./apply.js";
import { Effect } from "effect";
import type { CommandIntent } from "@/domain/models/intent.js";
import { rejectPending, withWriteSession } from "@/transactions/session.js";
import type { RecoveryReporter } from "@/transactions/recover.js";

export type WriteIntent = Extract<
  CommandIntent,
  { command: "config" | "registry" | "init" | "pack" | "track" | "remove" | "add" | "update" }
>;

function recoveryPolicy(intent: WriteIntent) {
  switch (intent.command) {
    case "registry":
    case "config":
    case "track":
      return "reject";
    case "pack":
      return intent.flags.format === "shadcn" ? "reject" : "recover";
    case "update":
      return intent.flags.expectPlan || intent.flags.guidedUpdate ? "reject" : "recover";
    case "add":
    case "remove":
    case "init":
      return "recover";
  }
}

export function runWriteCommand<A, E, R>(
  intent: WriteIntent,
  report: RecoveryReporter,
  program: Effect.Effect<A, E, R>,
) {
  return withWriteSession(
    intent.flags.cwd,
    recoveryPolicy(intent) === "recover" ? { recover: report } : rejectPending,
    program,
  );
}

export const applyCommandInstallation = Effect.fnUntraced(function* (
  intent: Extract<WriteIntent, { command: "add" | "update" }>,
  pending: Installation,
  review: { executionPlan: InstallationExecution; autoBase?: boolean; approvePackages: boolean },
) {
  const { executionPlan, autoBase, approvePackages } = review;
  const reviewed = intent.command === "update" && !!intent.flags.expectPlan;
  yield* applyOperation({
    kind: intent.command,
    pending: { ...pending, executionPlan },
    allowOutside: (yield* ConfigTag).install.allowOutsideProject,
    saveBase: !!intent.flags.saveBase,
    packages: approvePackages ? "allow" : reviewed ? "deny" : "skip",
  });
  if (!autoBase || !pending.plan.mutations.size) return 0;
  return yield* cachePrivateOriginals(pending).pipe(
    Effect.catch(() => Effect.succeed("failed" as const)),
  );
});
