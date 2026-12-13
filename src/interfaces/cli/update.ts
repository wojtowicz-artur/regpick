import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { FileChange } from "@/domain/changeSet.js";
import { beginReview } from "@/engine/review.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import { changedPlan } from "@/project/approval.js";
import { finishInstallation } from "@/project/installation.js";
import { loadUpdate } from "@/project/update.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { fileDiff } from "@/workflows/diff.js";
import { describeFile } from "@/workflows/merge.js";

const chooseFile = (file: FileChange, component: string) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    while (true) {
      const choice = yield* prompt.select({
        message: `Conflict in ${describeFile(file)} (${component})`,
        options: [
          { value: "diff", label: "Show diff" },
          { value: "local", label: "Keep local changes", hint: "Leave this path untouched" },
          { value: "registry", label: "Accept registry version", hint: "Write this file" },
          { value: "skip", label: "Skip component", hint: "Also skip updates that require it" },
          { value: "abort", label: "Abort", hint: "Cancel the entire update" },
        ],
      });
      if (choice === "local" || choice === "registry" || choice === "skip") return choice;
      if (choice !== "diff") return yield* new UserCancelled({ message: "Update cancelled." });
      const patch = yield* fileDiff(file);
      yield* prompt.log(patch ?? "Diff too large. Review this file separately.");
    }
  });

// Selection, menus and consent live at the terminal boundary.
export const planCliUpdate = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    if (flags.candidate)
      return yield* new ValidationError({ message: "Candidates are read-only." });
    const session = yield* loadUpdate({ ...flags, diff: false });
    if ("reason" in session) {
      if (flags.expectPlan) return yield* changedPlan();
      return session;
    }
    const { candidates, selectedRoots, filtered, updates } = session;
    const prompt = yield* PromptPort;
    const interactive = !flags.all && !flags.yes && !flags.expectPlan;
    let roots = selectedRoots;
    if (!filtered && interactive) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: "Select updates by name or use --all or --yes in a non-interactive terminal.",
        });
      const selected = yield* prompt.multiselect({
        message: "Select components to update, including their required dependencies",
        options: updates.map(({ item, source }, i) => ({
          value: String(i),
          label: `${item.name} (${source})`,
        })),
      });
      roots = updates.filter((_, i) => selected.includes(String(i)));
    }
    const review = beginReview(candidates, roots);
    if (interactive && prompt.interactive && !flags.overwrite) {
      for (const question of review.questions()) {
        if (!review.active(question)) continue;
        const { id, component, file } = question;
        const choice = yield* chooseFile(file, component.item.name + " from " + component.source);
        const removed = review.decide({
          id,
          choice: choice === "skip" ? "skip-component" : choice,
        });
        if (removed?.length)
          yield* prompt.warn("Skipped updates: " + removed.map((c) => c.item.name).join(", "));
      }
    }
    const pending = yield* finishInstallation(flags, session, review.changes(), review.decisions);
    if (flags.expectPlan) {
      if (!("planId" in pending) || pending.planId !== flags.expectPlan)
        return yield* changedPlan();
      if (
        !flags.yes &&
        !(yield* prompt.confirm({
          message: "Apply reviewed plan " + pending.planId + "?",
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Update cancelled." });
    }
    return pending;
  });
