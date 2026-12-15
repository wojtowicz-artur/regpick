import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { InstallationExecution } from "@/engine/executionPlan.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { ExecPort } from "@/execution/exec/port.js";
import type { Installation } from "@/workflows/changes.js";
import { commitChanges } from "@/workflows/commit.js";
import { readDeclaredPackages } from "@/workflows/dependencies.js";
import { saveBases } from "./bases.js";
import { conflictGuidance, describeFile } from "@/workflows/merge.js";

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

export const writeInstallation = (
  command: "add" | "update",
  pending: Installation & { executionPlan: InstallationExecution },
  saveBase: boolean,
  approvePackages: boolean,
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
      allowOutside: (yield* ConfigTag).install.allowOutsideProject,
    });
  });
