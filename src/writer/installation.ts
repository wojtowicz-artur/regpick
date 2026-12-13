import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { InstallCommand } from "@/sdk/PackageManagerPlugin.js";
import { ExecPort } from "@/execution/exec/port.js";
import type { Installation } from "@/workflows/changes.js";
import { commitChanges } from "@/workflows/commit.js";
import { readDeclaredPackages } from "@/workflows/dependencies.js";
import { saveBases } from "./bases.js";
import { describeFile } from "@/workflows/merge.js";

export function checkInstallation(pending: Installation) {
  if (pending.candidate)
    return Effect.fail(new ValidationError({ message: "Candidates are read-only." }));
  const conflicts = pending.plan.changes.flatMap((change) =>
    change.files.filter((file) => file.action === "conflict").map(describeFile),
  );
  return conflicts.length
    ? Effect.fail(
        new ValidationError({
          message: `Local changes or untracked files conflict with registry files: ${conflicts.join(", ")}. Review them before retrying with --overwrite.`,
        }),
      )
    : Effect.void;
}

export const writeInstallation = (
  command: "add" | "update",
  pending: Installation,
  saveBase: boolean,
  commands: readonly InstallCommand[],
) =>
  Effect.gen(function* () {
    yield* checkInstallation(pending);
    const { plan, bases, declarations } = pending;
    const { cwd } = plan;
    if (!isDeepStrictEqual(declarations, yield* readDeclaredPackages(cwd)))
      return yield* new ValidationError({
        message: "Project package declarations changed while planning. Retry the command.",
      });
    if (saveBase || bases.some((change) => change.record.portableBases))
      yield* saveBases(cwd, bases, Boolean(saveBase));
    const installDependencies = commands.length
      ? (yield* ExecPort).installPackages(cwd, commands)
      : undefined;
    yield* commitChanges({
      command,
      plan,
      sheets: pending.sheets,
      installDependencies,
    });
  });
