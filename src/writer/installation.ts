import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { InstallationExecution } from "@/engine/executionPlan.js";
import { ExecPort } from "@/execution/exec/port.js";
import type { Installation } from "@/workflows/changes.js";
import { commitChanges } from "@/transactions/commit.js";
import { readDeclaredPackages } from "@/workflows/dependencies.js";
import { saveBases } from "./bases.js";
import { checkInstallation } from "@/project/installation.js";

export const writeInstallation = (
  command: "add" | "update",
  pending: Installation & { executionPlan: InstallationExecution },
  {
    saveBase,
    approvePackages,
    allowOutside,
  }: { saveBase: boolean; approvePackages: boolean; allowOutside: boolean },
) =>
  Effect.gen(function* () {
    yield* checkInstallation(pending);
    const { plan, bases, declarations, executionPlan } = pending;
    const { cwd } = plan;
    if (!isDeepStrictEqual(declarations, yield* readDeclaredPackages(cwd)))
      return yield* new ValidationError({
        message: "Project package declarations changed while planning. Retry the command.",
      });
    if (saveBase || bases.some((change) => change.record.portableBases))
      yield* saveBases(cwd, bases, Boolean(saveBase));
    const installPackages =
      approvePackages && executionPlan.packages.kind === "install"
        ? (yield* ExecPort).installPackages
        : undefined;
    yield* commitChanges({
      command,
      cwd,
      lockHash: pending.lockHash,
      next: plan.next,
      executionPlan,
      installPackages,
      allowOutside,
    });
  });
