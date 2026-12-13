import { Effect } from "effect";
import type { ComponentChange } from "@/domain/changeSet.js";
import { installationExecution } from "@/engine/executionPlan.js";
import type { Decision } from "@/engine/review.js";
import { noChanges, planInstallation } from "@/workflows/changes.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import type { RegpickLockfile } from "@/domain/models/state.js";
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

type Session = { previous: RegpickLockfile } & (
  | (Extract<ApprovalScope, { kind: "add" }> & { skipped: string[] })
  | { kind: "update"; candidate?: CandidateReview }
);

// Complete the graph and package decisions only after the reviewer has
// selected a scope. A candidate is preview-only and never has a write ID.
export const finishInstallation = (
  flags: InstallationInput,
  session: Session,
  scope: ComponentChange[],
  decisions: readonly Decision[] = [],
) =>
  Effect.gen(function* () {
    const skipped = session.kind === "add" ? session.skipped : [];
    if (!scope.some((change) => change.changed)) return noChanges("no_selection", skipped, scope);
    const pending = yield* planInstallation(flags.cwd, session.previous, scope, skipped);
    if (session.kind === "update" && session.candidate)
      return { ...pending, candidate: session.candidate };
    const packages = yield* preparePackages(pending.packages, flags);
    const executionPlan = installationExecution(pending.plan, pending.documents, packages);
    const planId = yield* installationPlanId(flags, pending, executionPlan, decisions, session);
    return { ...pending, executionPlan, planId };
  });
