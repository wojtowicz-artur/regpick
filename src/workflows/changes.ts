import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import {
  buildChangeSet,
  findComponent,
  planComponent,
  type ComponentChange,
} from "@/domain/changeSet.js";
import type {
  AddFlags,
  InstallPlan,
  InstallCommand,
  PlannedWrite,
  RegpickLockfile,
} from "@/domain/models/index.js";
import { ExecPort } from "@/execution/exec/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { showPreview } from "./preview.js";
import { commitChanges } from "./commit.js";
import { prepareFiles } from "./files.js";
import { checkOwnership } from "./targets.js";

export const prepareChanges = (
  command: "add" | "update",
  flags: AddFlags,
  previous: RegpickLockfile,
  source: string,
  plan: InstallPlan,
  skipped: PlannedWrite[] = [],
) =>
  Effect.gen(function* () {
    const records = new Map(
      plan.selectedItems.map((item) => [
        item.name,
        findComponent(previous, flags.cwd, source, item.name)?.[1],
      ]),
    );
    const excluded =
      command === "add"
        ? skipped
        : plan.plannedWrites.filter(({ item, relativeTarget }) =>
            records.get(item.name)?.skippedPaths?.includes(relativeTarget),
          );
    const plannedWrites = plan.plannedWrites.filter((write) => !excluded.includes(write));
    const byItem = yield* prepareFiles({ ...plan, plannedWrites }, flags.cwd);
    return plan.selectedItems.map((item) =>
      planComponent(
        source,
        item,
        records.get(item.name),
        byItem.get(item.name) ?? [],
        excluded
          .filter((write) => write.item.name === item.name)
          .map((write) => write.relativeTarget),
        command,
        Boolean(flags.overwrite),
      ),
    );
  });

export const applyChanges = (
  command: "add" | "update",
  flags: AddFlags,
  previous: RegpickLockfile,
  changes: ComponentChange[],
  commands: InstallCommand[],
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const { cwd } = flags;
    const exec = yield* ExecPort;
    const plan = buildChangeSet(cwd, previous, changes, new Date().toISOString());
    yield* checkOwnership(cwd, previous, plan.next);
    if (flags.dryRun) {
      yield* showPreview(plan, Boolean(flags.diff));
      if (flags.check)
        return yield* new ValidationError({
          message: `Updates available for ${changes.length} component(s).`,
        });
      return;
    }
    const conflicts = changes.flatMap((change) =>
      change.files.filter((file) => file.action === "conflict").map((file) => file.path),
    );
    if (conflicts.length)
      return yield* new ValidationError({
        message: `Local changes or untracked files conflict with registry files: ${conflicts.join(", ")}. Review them before retrying with --overwrite.`,
      });
    for (const change of changes) {
      if (change.detached.length)
        yield* prompt.warn(`No longer tracked, left on disk: ${change.detached.join(", ")}`);
    }
    yield* commitChanges({
      command,
      plan,
      installDependencies: commands.length ? exec.installPackages(cwd, commands) : undefined,
    });
  });
