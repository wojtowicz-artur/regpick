import type { TrackingResult } from "@/domain/models/results.js";
import { showDocumentChanges } from "./preview.js";
import { isQualified, itemPattern } from "@/domain/namespaces.js";
import { showBases } from "./checks.js";
import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { TrackIntent } from "@/domain/models/intent.js";
import type { TrackingPlan } from "@/project/track.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalField } from "@/interfaces/terminal.js";
export const confirmTracking = ({ flags: { yes } }: TrackIntent, pending: TrackingPlan) =>
  Effect.gen(function* () {
    const { result, next, changes } = pending;
    const prompt = yield* PromptPort;
    if (result.status === "unverified")
      return yield* new ValidationError({
        message:
          "Could not verify every original. Supply the installation commit and matching registry files. Nothing was tracked.",
      });
    if (!next) {
      yield* prompt.info("The selected files are already tracked.");
      return;
    }
    if (
      !yes &&
      !(yield* prompt.confirm({
        message: "Save the verified registry originals and lock records?",
        initialValue: false,
      }))
    )
      return yield* new UserCancelled({ message: "Tracking cancelled." });
    return () => prompt.success("Tracking " + countLabel(changes.length, "component") + ".");
  });

export const showTrackingPlan = Effect.fnUntraced(function* (result: TrackingResult) {
  const prompt = yield* PromptPort;
  yield* showDocumentChanges(result);
  yield* prompt.info("Comparing against " + (result.commit ?? "working files") + ".");
  for (const component of result.components) {
    yield* prompt.log(
      component.action +
        " " +
        terminalField(component.name) +
        " (" +
        terminalField(component.source) +
        ")",
    );
    for (const file of component.files) {
      yield* prompt.log(
        "  " +
          file.evidence.padEnd(16) +
          terminalField(file.path) +
          " (" +
          file.local +
          " locally)",
      );
      if (file.evidence === "not_in_commit")
        yield* prompt.warn("  Choose a --from commit that contains this path.");
      else if (file.evidence === "missing")
        yield* prompt.warn("  Restore the missing working file before tracking.");
      else if (file.evidence === "mismatch")
        yield* prompt.warn(
          component.existingBases
            ? "  Review the existing installation with regpick update --diff."
            : result.commit
              ? "  Check the registry version and aliases used at installation."
              : "  Use --from <install-commit> to verify the original before local edits.",
        );
      if (file.needsInstallationCommit)
        yield* prompt.warn(
          '  This file retains "use client" with rsc disabled. Verify it with --from <install-commit>.',
        );
      else if (file.shadcnTransform?.useClient === "keep")
        yield* prompt.log('  Keep the original "use client" directive on updates.');
      if (file.diff !== undefined)
        yield* prompt.log(file.diff ?? "Diff too large. Review this file separately.");
    }
    if (!component.files.length) yield* prompt.warn("No files to verify for this item.");
    if (component.blockReason === "paths_changed")
      yield* prompt.warn(
        "The lock contains skipped or removed paths. Review them with update --diff.",
      );
    const bases = component.existingBases;
    if (bases) {
      if (bases.files) yield* showBases(bases);
      // Only include safe, unambiguous arguments in a copyable command.
      const selection =
        isQualified(component.name) || itemPattern.test(component.name) ? " " + component.name : "";
      yield* prompt.info(
        `Existing ${bases.storage} bases verified for ${bases.verified}/${bases.total} files. Track leaves them unchanged.`,
      );
      if (bases.unreadable)
        yield* prompt.warn(
          "Some bases could not be read. Check the cache or restore the original portable files.",
        );
      if (bases.storage === "private" && result.bases === "portable")
        yield* prompt.warn(
          "To share these bases, preview regpick update" +
            selection +
            " --portable --diff. Review any upstream changes too.",
        );
      else if (bases.verified < bases.total && !bases.unreadable)
        yield* prompt.warn(
          "Missing merge bases. Review regpick update" +
            selection +
            (bases.storage === "portable" ? " --portable" : " --save-base") +
            " --diff.",
        );
    }
    const packages = [...component.dependencies, ...component.devDependencies];
    if (packages.length)
      yield* prompt.log("  No package installation for " + packages.map(terminalField).join(", "));
  }
  if (result.status === "ready")
    yield* prompt.info(
      "Track saves lock records and " +
        result.bases +
        " merge bases only for new components. Existing code and package declarations stay unchanged.",
    );
  if (result.status === "unverified")
    yield* prompt.warn(
      result.commit
        ? "No files will be tracked. Check the installation commit, paths and matching registry version."
        : "No files will be tracked. Review track --diff and use --from <install-commit> for edited files.",
    );
});
