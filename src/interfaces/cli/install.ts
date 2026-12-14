import { Effect } from "effect";
import { installationExecution, type PackageExecution } from "@/engine/executionPlan.js";
import { documentView } from "@/workflows/documents.js";
import { showDocumentChanges } from "./output.js";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { AddFlags, DependencyPlan } from "@/domain/models/index.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalLabel } from "@/interfaces/terminal.js";
import { preparePackages } from "@/project/packages.js";
import type { Installation } from "@/workflows/changes.js";
import { describeDependency } from "@/workflows/dependencies.js";
import { saveBases } from "@/writer/bases.js";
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
    yield* showDocumentChanges(documentView(pending.documents, prompt.interactive && !flags.yes));
    if (
      pending.documents.some((doc) => doc.content !== undefined) &&
      !flags.yes &&
      !("expectPlan" in flags && flags.expectPlan)
    ) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message:
            "Review changes to shared CSS or JSON with --diff and use --yes to approve them.",
        });
      if (
        !(yield* prompt.confirm({
          message: "Apply these changes to shared CSS or JSON?",
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Shared document changes cancelled." });
    }
    for (const change of changes) {
      if (change.detached.length)
        yield* prompt.warn(`No longer tracked, left on disk: ${change.detached.join(", ")}`);
    }
    const executionPlan =
      pending.executionPlan ??
      installationExecution(
        pending.plan,
        pending.documents,
        yield* preparePackages(packages, flags),
      );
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
    if (command === "add" && prompt.interactive && !flags.yes) {
      const written = executionPlan.targets.filter(
        (target) => target.resource === "file" && target.kind === "write",
      );
      yield* prompt.success(
        `Processed ${countLabel(changes.length, "component")}. Wrote ${countLabel(written.length, "source file")}.`,
      );
      for (const file of written) yield* prompt.info(terminalLabel(file.path));
      if (flags.autoBase && written.length) {
        // Optional caching runs only after a successful commit. Portable originals
        // and explicit --save-base remain mandatory in writeInstallation.
        const privateChanges = changes
          .filter((change) => !change.record.portableBases)
          .map((change) => ({
            ...change,
            files: change.files.filter((file) => pending.plan.mutations.has(file)),
          }));
        yield* saveBases(flags.cwd, privateChanges).pipe(
          Effect.matchEffect({
            onSuccess: (count) =>
              count
                ? prompt.info(`Saved ${countLabel(count, "private original")} for future merges.`)
                : Effect.void,
            onFailure: () =>
              prompt.warn(
                "Installation succeeded but some private originals could not be saved. Check cache permissions and run regpick doctor --bases before editing.",
              ),
          }),
        );
      }
      if (written.length && flags.saveBase)
        yield* prompt.info(
          flags.portable
            ? "Portable originals requested in .regpick/bases."
            : "Private originals requested for future merges.",
        );
      yield* prompt.info(
        "Check tracked files with regpick status and originals with regpick doctor --bases.",
      );
      if (written.length && !flags.saveBase && !flags.autoBase)
        yield* prompt.info(
          "Before editing, preview regpick update --save-base --diff to prepare for future merges.",
        );
      else yield* prompt.info("Review future changes with regpick preview update --merge --diff.");
    }
    if (command === "update") {
      for (const change of changes)
        for (const file of change.files)
          if (file.action === "merge") yield* prompt.success(`Merged ${file.path}`);
      yield* prompt.success(`Updated ${countLabel(changes.length, "component")}.`);
    }
  });
