import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { indexComponents } from "@/domain/changeSet.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import type { AddIntent } from "@/domain/models/intent.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { noChanges, planInstallation, prepareChanges } from "../changes.js";
import { approveInstallation, loadSelection } from "./steps.js";

export const planAdd = (intent: AddIntent) =>
  Effect.gen(function* () {
    const { flags } = intent;
    const config = yield* ConfigTag;
    const { items, source, roots } = yield* loadSelection(intent);
    const plan = yield* buildInstallPlan(items, flags.cwd, config);
    const lockfile = yield* LockfilePort;
    const { value: previous } = yield* lockfile.read(flags.cwd);
    const installed = indexComponents(previous, flags.cwd)(source);
    const approved = yield* approveInstallation(plan, flags, { roots, installed });
    const skipped = approved.skipped.map((file) => file.relativeTarget);
    if (!approved.selectedItems.length) return noChanges("no_selection", skipped);
    const changes = yield* prepareChanges(
      "add",
      { ...flags, overwrite: approved.overwrite },
      installed,
      source,
      approved,
      approved.skipped,
      approved.snapshots,
    );
    return yield* planInstallation(flags.cwd, previous, changes, skipped);
  });
