import { Effect } from "effect";
import type { AddSelection } from "@/domain/addPlan.js";
import type { AddFlags, AddIntent, InstallPlan } from "@/domain/models/index.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { finishAdd, inspectAdd, prepareAdd, selectAdd } from "@/project/add.js";

export const approveInstallation = (plan: InstallPlan, flags: AddFlags, selection: AddSelection) =>
  Effect.gen(function* () {
    const targets = yield* inspectAdd(plan, flags, selection);
    if (flags.dryRun || flags.yes) return yield* targets.defaults();
    const prompt = yield* PromptPort;
    const { skipped } = yield* prompt.resolveConflicts(targets.conflicts, targets.policy);
    const approved = yield* targets.approve(skipped, targets.policy !== "skip");
    if (approved.plannedWrites.length) yield* prompt.confirmInstall(approved);
    return approved;
  });

export const planCliAdd = (intent: AddIntent) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const { selection, plan } = yield* selectAdd(intent, (items) =>
      prompt.selectItems(items, intent),
    );
    const approved = yield* approveInstallation(plan, intent.flags, selection);
    const session = yield* prepareAdd(intent.flags, selection, approved);
    return yield* finishAdd(intent.flags.cwd, session);
  });
