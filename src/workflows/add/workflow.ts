import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import { buildInstallLockfile } from "@/domain/installLockfile.js";
import type { AddIntent } from "@/domain/models/intent.js";
import { ExecPort } from "@/execution/exec/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { commitChanges } from "../commit.js";
import { prepareFiles } from "../files.js";
import { approveInstallation, loadSelection } from "./steps.js";

export const addWorkflow = (intent: AddIntent) =>
  Effect.gen(function* () {
    const { cwd } = intent.flags;
    const config = yield* ConfigTag;
    const { items, source } = yield* loadSelection(intent);
    const plan = yield* buildInstallPlan(items, cwd, config);
    const approved = yield* approveInstallation(plan, intent.flags);
    if (approved.selectedItems.length === 0) return;

    const lockfile = yield* LockfilePort;
    const previous = yield* lockfile.read(cwd);
    const { output, filesByItem } = yield* prepareFiles(approved, cwd);
    const next = buildInstallLockfile(
      previous,
      approved,
      source,
      filesByItem,
      new Date().toISOString(),
    );

    const exec = yield* ExecPort;
    const { dependencies, devDependencies } = approved.dependencyPlan;
    yield* commitChanges({
      command: "add",
      cwd,
      output,
      previous,
      next,
      installDependencies: approved.shouldInstallDeps
        ? Effect.suspend(() => exec.installPackages(cwd, dependencies, devDependencies))
        : undefined,
    });
  });
