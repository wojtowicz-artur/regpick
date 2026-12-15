import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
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
    const packages = yield* preparePackages(pending.packages, flags);
    const executionPlan = installationExecution(pending.plan, pending.documents, packages);
    const planId = yield* installationPlanId(
      flags,
      pending,
      executionPlan,
      [...decisions, ...Array.from(answers ?? [], ([id, choice]) => ({ id, choice }))],
      session,
    );
    return { ...pending, executionPlan, planId };
  });
