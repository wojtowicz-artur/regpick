import { Effect } from "effect";
import type { UserCancelled } from "@/core/errors.js";
import { ConfigTag } from "@/configuration/port.js";
import {
  buildInstallPlan,
  excludeSkippedWrites,
  resolveOverwritePolicy,
  type AddSelection,
} from "@/domain/addPlan.js";
import type {
  AddFlags,
  AddIntent,
  InstallPlan,
  OverwritePolicy,
  PlannedWrite,
} from "@/domain/models/index.js";
import { inspectInstallTargets, noChanges, prepareChanges } from "@/workflows/changes.js";
import { previewInstallation } from "@/workflows/preview.js";
import { planScope } from "./installation.js";
import { loadSelection, type ChooseItems } from "./selection.js";

type AddReview = {
  resolveConflicts: (
    conflicts: PlannedWrite[],
    policy: OverwritePolicy,
  ) => Effect.Effect<{ skipped: PlannedWrite[] }, UserCancelled>;
  confirmInstall: (plan: InstallPlan) => Effect.Effect<void, UserCancelled>;
};

export const approveInstallation = (
  plan: InstallPlan,
  flags: AddFlags,
  selection: AddSelection,
  review?: AddReview,
) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const { snapshots } = yield* inspectInstallTargets(
      flags.cwd,
      plan.plannedWrites.map((write) => write.absoluteTarget),
    );
    const conflicts = plan.plannedWrites.filter(
      (write) => snapshots.get(write.absoluteTarget)?.hash !== null,
    );
    const policy = resolveOverwritePolicy(flags, config.install.overwritePolicy);
    const interactive = review && !flags.dryRun && !flags.yes;
    const skipped = interactive
      ? (yield* review.resolveConflicts(conflicts, policy)).skipped
      : policy === "skip"
        ? conflicts
        : [];
    const remaining = yield* excludeSkippedWrites(plan, skipped, selection);
    const overwrite = interactive ? policy !== "skip" : policy === "overwrite";
    const approved = { ...remaining, skipped, snapshots, overwrite };
    if (interactive && approved.plannedWrites.length) yield* review.confirmInstall(approved);
    return approved;
  });

type AddChoices = { choose: ChooseItems; review?: AddReview };

export const loadAdd = (intent: AddIntent, choices?: AddChoices) =>
  Effect.gen(function* () {
    const { flags } = intent;
    const config = yield* ConfigTag;
    const selection = yield* loadSelection(intent, choices?.choose);
    const { installed, source, previous, roots } = selection;
    const plan = yield* buildInstallPlan(selection.items, flags.cwd, config);
    const approved = yield* approveInstallation(plan, flags, selection, choices?.review);
    const skipped = approved.skipped.map((file) => file.relativeTarget);
    if (!approved.selectedItems.length) return noChanges("no_selection", skipped);
    const candidates = yield* prepareChanges(
      "add",
      { ...flags, overwrite: approved.overwrite },
      installed,
      source,
      approved,
      approved.skipped,
      approved.snapshots,
    );
    const requested = new Set(roots.map((item) => item.name));
    return {
      kind: "add" as const,
      previous: previous.value,
      lockHash: previous.hash,
      candidates,
      skipped,
      selectedRoots: candidates.filter((change) => requested.has(change.item.name)),
      skippedInputs: approved.skipped.map((write) => ({
        path: write.relativeTarget,
        before: approved.snapshots.get(write.absoluteTarget)!,
      })),
    };
  });

// Add previews and terminal consent stop before package command construction.
export const planAdd = (intent: AddIntent, choices?: AddChoices) =>
  Effect.gen(function* () {
    const session = yield* loadAdd(intent, choices);
    if ("reason" in session) return session;
    return yield* planScope(intent.flags.cwd, session, session.candidates, "no_updates");
  });

export const previewAdd = (intent: AddIntent, choose?: ChooseItems) =>
  planAdd(intent, choose ? { choose } : undefined).pipe(
    Effect.flatMap((pending) => previewInstallation("add", intent.flags, pending)),
  );
