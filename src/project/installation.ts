import { ValidationError } from "@/core/errors.js";
import { conflictGuidance, describeFile } from "@/workflows/merge.js";
import type { Installation } from "@/workflows/changes.js";
import { Effect } from "effect";
import { ConfigTag } from "@/configuration/port.js";
import { checkedResources } from "@/workflows/resources.js";
import { documentQuestions, type DocumentAnswers } from "@/workflows/documents.js";
import { buildChangeSet, type ComponentChange } from "@/domain/changeSet.js";
import { installationExecution } from "@/engine/executionPlan.js";
import type { Decision } from "@/engine/review.js";
import { noChanges, planInstallation } from "@/workflows/changes.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import type { ProjectState } from "@/domain/models/state.js";
import type { CandidateReview } from "@/workflows/changes.js";
import { installationPlanId, type ApprovalScope } from "./approval.js";
import { preparePackages } from "./packages.js";

export type InstallationInput = Pick<
  UpdateIntent["flags"],
  | "cwd"
  | "components"
  | "registry"
  | "exclude"
  | "candidate"
  | "merge"
  | "overwrite"
  | "portable"
  | "saveBase"
  | "offline"
  | "diff"
>;

type Session = { previous: ProjectState; lockHash: string | null } & (
  | (Extract<ApprovalScope, { kind: "add" }> & { skipped: string[] })
  | { kind: "update"; candidate?: CandidateReview }
);

export const reviewUpdateDocuments = (
  cwd: string,
  previous: ProjectState,
  scope: ComponentChange[],
) =>
  Effect.gen(function* () {
    const changes = scope.filter((c) => c.changed);
    if (!changes.some((c) => c.record.cssVariables?.length || c.record.jsonProperties?.length))
      return [];
    const { next } = buildChangeSet(cwd, previous, changes, "");
    const resources = yield* checkedResources(cwd, previous, next, (yield* ConfigTag).install);
    const questions = yield* documentQuestions(cwd, resources);
    const selected = new Map(changes.map((c) => [JSON.stringify([c.source, c.item.name]), c]));
    return questions.map((question) => ({
      ...question,
      owners: question.conflict.owners.flatMap((owner) => {
        const record = next.components[owner];
        const change = selected.get(JSON.stringify([record.source, record.name ?? owner]));
        return change ? [{ owner, change }] : [];
      }),
    }));
  });

// Complete the graph and package decisions only after the reviewer has
// selected a scope. A candidate is preview-only and never has a write ID.
export const finishInstallation = (
  flags: InstallationInput,
  session: Session,
  scope: ComponentChange[],
  decisions: readonly Decision[] = [],
  answers?: DocumentAnswers,
) =>
  Effect.gen(function* () {
    const skipped = session.kind === "add" ? session.skipped : [];
    if (!scope.some((change) => change.changed)) return noChanges("no_selection", skipped, scope);
    const pending = yield* planInstallation(
      flags.cwd,
      session.previous,
      session.lockHash,
      scope,
      skipped,
      answers,
    );
    if (session.kind === "update" && session.candidate)
      return { ...pending, candidate: session.candidate };
    const executionPlan = yield* prepareExecution(pending, flags);
    const planId = yield* installationPlanId(
      flags,
      pending,
      executionPlan,
      [...decisions, ...Array.from(answers ?? [], ([id, choice]) => ({ id, choice }))],
      session,
    );
    return { ...pending, executionPlan, planId };
  });

export function checkInstallation(pending: Installation) {
  if (pending.candidate)
    return Effect.fail(new ValidationError({ message: "Candidates are read-only." }));
  const conflicts = pending.plan.changes.flatMap((change) =>
    change.files.filter((file) => file.action === "conflict"),
  );
  return conflicts.length
    ? Effect.fail(
        new ValidationError({
          message: `Local changes or untracked files conflict with registry files: ${conflicts.map(describeFile).join(", ")}. ${conflictGuidance(conflicts)} Use --overwrite only to discard the conflicting local versions.`,
        }),
      )
    : Effect.void;
}

// Reviewed updates already carry the exact commands covered by their digest.
// A CLI add builds them only after the user has reviewed document edits.
export const prepareExecution = (pending: Installation, flags: InstallationInput) =>
  pending.executionPlan
    ? Effect.succeed(pending.executionPlan)
    : Effect.map(preparePackages(pending.packages, flags), (packages) =>
        installationExecution(pending.plan, pending.documents, packages),
      );
