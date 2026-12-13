import { Effect } from "effect";
import { installationExecution, type PackageExecution } from "@/engine/executionPlan.js";
import { cssView } from "@/workflows/stylesheets.js";
import { showCssVariables } from "./output.js";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { AddFlags, DependencyPlan } from "@/domain/models/index.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { preparePackages } from "@/project/packages.js";
import type { Installation } from "@/workflows/changes.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { checkInstallation, writeInstallation } from "@/writer/installation.js";

export const approveDependencies = (
  plan: DependencyPlan,
  flags: AddFlags,
  execution: PackageExecution,
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (execution.kind === "offline")
      yield* prompt.warn(
        "Offline mode skipped package installation. Run regpick doctor to review undeclared dependencies.",
      );
    if (execution.kind !== "install") return false;
    if (!flags.yes && !prompt.interactive)
      return yield* new ValidationError({
        message:
          "New packages require approval. Review the plan with --dry-run, then pass --yes to install them in a non-interactive terminal.",
      });
    if (
      flags.yes ||
      (yield* prompt.confirmDependencyInstall(
        plan.dependencies,
        plan.devDependencies,
        execution.manager,
      ))
    )
      return true;
    yield* prompt.warn(
      "Package installation skipped. Run regpick doctor to review undeclared dependencies.",
    );
    return false;
  });

export const applyInstallation = (
  command: "add" | "update",
  flags: AddFlags,
  pending: Installation,
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const {
      plan: { changes },
      packages,
      warnings,
    } = pending;
    for (const issue of warnings) yield* prompt.warn(describeDependency(issue));
    yield* checkInstallation(pending);
    yield* showCssVariables(cssView(pending.sheets, prompt.interactive && !flags.yes).cssVariables);
    if (
      pending.sheets.some((sheet) => sheet.content !== undefined) &&
      !flags.yes &&
      !("expectPlan" in flags && flags.expectPlan)
    ) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: "Review cssVars with --diff and use --yes to approve stylesheet changes.",
        });
      if (
        !(yield* prompt.confirm({
          message: "Apply these stylesheet changes?",
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Stylesheet changes cancelled." });
    }
    for (const change of changes) {
      if (change.detached.length)
        yield* prompt.warn(`No longer tracked, left on disk: ${change.detached.join(", ")}`);
    }
    const executionPlan =
      pending.executionPlan ??
      installationExecution(pending.plan, pending.sheets, yield* preparePackages(packages, flags));
    const approvePackages = yield* approveDependencies(packages, flags, executionPlan.packages);
    if (
      "expectPlan" in flags &&
      flags.expectPlan &&
      !flags.offline &&
      (packages.dependencies.length || packages.devDependencies.length) &&
      !approvePackages
    )
      return yield* new ValidationError({
        message: "The reviewed plan requires package installation. Nothing was applied.",
      });
    yield* writeInstallation(
      command,
      { ...pending, executionPlan },
      !!flags.saveBase,
      approvePackages,
    );
    if (command === "update") {
      for (const change of changes)
        for (const file of change.files)
          if (file.action === "merge") yield* prompt.success(`Merged ${file.path}`);
      yield* prompt.success(`Updated ${countLabel(changes.length, "component")}.`);
    }
  });
