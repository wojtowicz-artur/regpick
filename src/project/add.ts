import { Effect } from "effect";
import type { Snapshot } from "@/domain/changeSet.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import {
  buildInstallPlan,
  excludeSkippedWrites,
  resolveOverwritePolicy,
  type AddSelection,
} from "@/domain/addPlan.js";
import type { AddFlags, AddIntent, InstallPlan, PlannedWrite } from "@/domain/models/index.js";
import { noChanges, planInstallation, prepareChanges } from "@/workflows/changes.js";
import { inspectInstallTargets } from "@/workflows/targets.js";
import { loadSelection, type ChooseItems } from "./selection.js";

export const inspectAdd = (plan: InstallPlan, flags: AddFlags, selection: AddSelection) =>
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
    const approve = (skipped: PlannedWrite[], overwrite: boolean) =>
      excludeSkippedWrites(plan, skipped, selection).pipe(
        Effect.map((approved) => ({ ...approved, skipped, snapshots, overwrite })),
      );
    return {
      conflicts,
      policy,
      approve,
      defaults: () => approve(policy === "skip" ? conflicts : [], policy === "overwrite"),
    };
  });

export const selectAdd = (intent: AddIntent, choose?: ChooseItems) =>
  Effect.gen(function* () {
    const config = yield* ConfigTag;
    const selection = yield* loadSelection(intent, choose);
    const plan = yield* buildInstallPlan(selection.items, intent.flags.cwd, config);
    return { selection, plan };
  });

type Approved = InstallPlan & {
  skipped: PlannedWrite[];
  snapshots: ReadonlyMap<string, Snapshot>;
  overwrite: boolean;
};
type Selection = Effect.Success<ReturnType<typeof loadSelection>>;

export const prepareAdd = (
  flags: AddFlags,
  { installed, source, previous, roots }: Selection,
  approved: Approved,
) =>
  Effect.gen(function* () {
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

export const loadAdd = (intent: AddIntent) =>
  Effect.gen(function* () {
    const { selection, plan } = yield* selectAdd(intent);
    const targets = yield* inspectAdd(plan, intent.flags, selection);
    return yield* prepareAdd(intent.flags, selection, yield* targets.defaults());
  });

export const finishAdd = (cwd: string, session: Effect.Success<ReturnType<typeof prepareAdd>>) =>
  "reason" in session
    ? Effect.succeed(session)
    : !session.candidates.some((change) => change.changed)
      ? Effect.succeed(noChanges("no_updates", session.skipped, session.candidates))
      : planInstallation(
          cwd,
          session.previous,
          session.lockHash,
          session.candidates,
          session.skipped,
        );
