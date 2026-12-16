import { ValidationError } from "@/core/errors.js";
import { conflictGuidance, describeFile } from "@/workflows/merge.js";
import type { Installation } from "@/workflows/changes.js";
import { Effect } from "effect";
import { ConfigTag } from "@/configuration/port.js";
import { checkedResources } from "@/workflows/resources.js";
import { documentQuestions, type DocumentAnswers } from "@/workflows/documents.js";
import { buildChangeSet, type ComponentChange } from "@/domain/changeSet.js";
import { installationExecution } from "@/engine/executionPlan.js";
import { beginReview, type Decision } from "@/engine/review.js";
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

type Session = {
  candidates: ComponentChange[];
  selectedRoots: ComponentChange[];
  previous: ProjectState;
  lockHash: string | null;
} & (
  | (Extract<ApprovalScope, { kind: "add" }> & { skipped: string[] })
  | { kind: "update"; candidate?: CandidateReview }
);

const reviewUpdateDocuments = (cwd: string, previous: ProjectState, scope: ComponentChange[]) =>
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
      allowLocal: question.conflict.reason !== "differing_requirements",
      allowRegistry: question.incoming !== undefined,
      owners: question.conflict.owners.flatMap((owner) => {
        const record = next.components[owner];
        const change = selected.get(JSON.stringify([record.source, record.name ?? owner]));
        return change ? [{ owner, change }] : [];
      }),
    }));
  });

export const planScope = (
  cwd: string,
  session: Session,
  scope: ComponentChange[],
  emptyReason: "no_updates" | "no_selection",
  answers?: DocumentAnswers,
) =>
  Effect.gen(function* () {
    const skipped = session.kind === "add" ? session.skipped : [];
    if (!scope.some((change) => change.changed)) return noChanges(emptyReason, skipped, scope);
    return yield* planInstallation(
      cwd,
      session.previous,
      session.lockHash,
      scope,
      skipped,
      answers,
    );
  });

// Bind answers, scope and approval to the same snapshot. A candidate is
// preview-only and never has a write ID.
export function openReview(
  flags: InstallationInput,
  session: Session,
  roots = session.selectedRoots,
) {
  const review = beginReview(session.candidates, roots, session.kind);
  const answer = (decision: Decision) =>
    Effect.gen(function* () {
      const removed = review.decide(decision);
      if (!removed)
        return yield* new ValidationError({
          message: "Unknown, duplicate or inactive conflict answer.",
        });
      return removed;
    });
  const finish = (answers?: DocumentAnswers) =>
    Effect.gen(function* () {
      const pending = yield* planScope(
        flags.cwd,
        session,
        review.changes(),
        "no_selection",
        answers,
      );
      if ("reason" in pending) return pending;
      if (session.kind === "update" && session.candidate)
        return { ...pending, candidate: session.candidate };
      const executionPlan = yield* prepareExecution(pending, flags);
      const planId = yield* installationPlanId(
        flags,
        pending,
        executionPlan,
        [...review.decisions, ...Array.from(answers ?? [], ([id, choice]) => ({ id, choice }))],
        session,
      );
      return { ...pending, executionPlan, planId };
    });
  return {
    questions: review.questions,
    changes: review.changes,
    decisions: review.decisions,
    restore: (answers: readonly Decision[]) => answers.every((decision) => review.decide(decision)),
    answer,
    skip: review.skip,
    documents: () => reviewUpdateDocuments(flags.cwd, session.previous, review.changes()),
    finish,
  };
}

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
