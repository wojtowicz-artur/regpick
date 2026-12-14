import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { FileChange } from "@/domain/changeSet.js";
import { beginReview, type Conflict } from "@/engine/review.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import { changedPlan } from "@/project/approval.js";
import { finishInstallation, reviewUpdateDocuments } from "@/project/installation.js";
import { loadUpdate } from "@/project/update.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalLabel } from "@/interfaces/terminal.js";
import { fileDiff } from "@/workflows/diff.js";
import { describeFile } from "@/workflows/merge.js";

const chooseFile = (file: FileChange, component: string, remaining: number) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    while (true) {
      const choice = yield* prompt.select({
        message: `Conflict in ${describeFile(file)} (${component})`,
        options: [
          { value: "diff", label: "Show diff" },
          { value: "local", label: "Keep local changes", hint: "Leave this path untouched" },
          { value: "registry", label: "Accept registry version", hint: "Write this file" },
          ...(remaining > 1
            ? [
                {
                  value: "group",
                  label: "Review several files",
                  hint: `Choose from ${remaining} unresolved files`,
                },
              ]
            : []),
          { value: "skip", label: "Skip component", hint: "Also skip updates that require it" },
          { value: "abort", label: "Abort", hint: "Cancel the entire update" },
        ],
      });
      if (choice === "local" || choice === "registry" || choice === "skip" || choice === "group")
        return choice;
      if (choice !== "diff") return yield* new UserCancelled({ message: "Update cancelled." });
      const patch = yield* fileDiff(file);
      yield* prompt.log(patch ?? "Diff too large. Review this file separately.");
    }
  });

const chooseGroup = (questions: readonly Conflict[]) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const ids = yield* prompt.multiselect({
      message: "Select conflicts to review together (empty selection goes back)",
      required: false,
      options: questions.map(({ id, file, component }) => ({
        value: id,
        label: describeFile(file),
        hint: component.item.name + " from " + component.source,
      })),
    });
    if (!ids.length) return;
    const selected = new Set(ids);
    const files = questions.filter((q) => selected.has(q.id));
    if (files.length !== ids.length)
      return yield* new ValidationError({ message: "Invalid conflict selection." });
    for (const { file, component } of files)
      yield* prompt.info(
        terminalLabel(`${describeFile(file)} (${component.item.name} from ${component.source})`),
      );
    while (true) {
      const choice = yield* prompt.select({
        message: `Review selected conflicts (${files.length})`,
        options: [
          { value: "diff", label: "Show selected diffs" },
          { value: "local", label: "Keep local changes for selected files" },
          { value: "registry", label: "Accept registry versions for selected files" },
          { value: "back", label: "Back to individual review" },
          { value: "abort", label: "Abort update" },
        ],
      });
      if (choice === "back") return;
      if (choice === "diff") {
        for (const { file } of files) {
          yield* prompt.info(terminalLabel(describeFile(file)));
          yield* prompt.log(
            (yield* fileDiff(file)) ?? "Diff too large. Review this file separately.",
          );
        }
        continue;
      }
      if (choice !== "registry" && choice !== "local")
        return yield* new UserCancelled({ message: "Update cancelled." });
      if (
        choice === "registry" &&
        !(yield* prompt.confirm({
          message: `Replace local changes in the selected files (${files.length}) with registry versions?`,
          initialValue: false,
        }))
      )
        return;
      return files.map(({ id }) => ({ id, choice }) as const);
    }
  });

const chooseDocuments = (
  cwd: string,
  previous: Parameters<typeof reviewUpdateDocuments>[1],
  review: ReturnType<typeof beginReview>,
) =>
  Effect.gen(function* () {
    const answers = new Map<string, "local" | "registry">();
    const prompt = yield* PromptPort;
    // Skipping an owner can change requirements even for earlier questions.
    reviewScope: while (true) {
      answers.clear();
      const questions = yield* reviewUpdateDocuments(cwd, previous, review.changes());
      for (const { id, conflict, local, incoming, missingParent, owners } of questions) {
        const key =
          conflict.kind === "css-variable"
            ? conflict.selector + " " + conflict.name
            : conflict.pointer;
        yield* prompt.info(
          terminalLabel(`${conflict.path} · ${key} · Owners: ${conflict.owners.join(", ")}`),
        );
        const disagreement = conflict.reason === "differing_requirements";
        if (disagreement)
          yield* prompt.warn(
            "Owners require different values. Select compatible updates together.",
          );
        else {
          yield* prompt.log(terminalLabel("Local: " + (local ?? "(missing)")));
          if (incoming !== undefined) yield* prompt.log(terminalLabel("Registry: " + incoming));
          else if (missingParent)
            yield* prompt.warn("Create the missing parent object before restoring this property.");
          else yield* prompt.warn("A scalar cannot replace a local object or array.");
        }
        const choice = yield* prompt.select({
          message: "Resolve shared document conflict",
          options: [
            ...(!disagreement
              ? [
                  {
                    value: "local",
                    label: local === undefined ? "Keep missing" : "Keep local value",
                    hint: "Leave this member unmanaged",
                  },
                ]
              : []),
            ...(incoming !== undefined
              ? [
                  {
                    value: "registry",
                    label: "Accept registry value",
                    hint: "Regpick will manage this member",
                  },
                ]
              : []),
            ...owners.map(({ owner }, i) => ({
              value: "skip:" + i,
              label: terminalLabel("Skip component " + owner),
              hint: "Also skip updates that require it",
            })),
            { value: "abort", label: "Cancel update" },
          ],
        });
        const skipped = owners.find((_, i) => choice === "skip:" + i);
        if (skipped) {
          const removed = review.skip(skipped.change);
          yield* prompt.warn(
            terminalLabel("Skipped updates: " + removed.map((c) => c.item.name).join(", ")),
          );
          continue reviewScope;
        }
        if (
          (choice === "local" && !disagreement) ||
          (choice === "registry" && incoming !== undefined)
        )
          answers.set(id, choice);
        else return yield* new UserCancelled({ message: "Update cancelled." });
      }
      break;
    }
    return answers;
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
      if (flags.guidedUpdate) {
        const files = updates.flatMap((change) => change.files);
        const merges = files.filter((file) => file.action === "merge").length;
        const conflicts = files.filter((file) => file.action === "conflict");
        const missing = conflicts.filter((file) => file.mergeIssue === "missing_base").length;
        yield* prompt.info(
          `Available updates for ${countLabel(updates.length, "component")}. ${countLabel(merges, "automatic merge")}, ${countLabel(conflicts.length, "file conflict")}.`,
        );
        if (missing)
          yield* prompt.warn(
            `Missing verified originals for ${countLabel(missing, "file")}. Run regpick doctor --bases to investigate before replacing local edits.`,
          );
      }
      const selected = yield* prompt.multiselect({
        message: "Select components to update, including their required dependencies",
        options: updates.map(({ item, source, files }, i) => ({
          ...(flags.guidedUpdate && {
            hint: files.some((f) => f.action === "conflict")
              ? "Review file conflicts"
              : files.some((f) => f.action === "merge")
                ? "Includes automatic merges"
                : undefined,
          }),
          value: String(i),
          label: `${item.name} (${source})`,
        })),
      });
      roots = updates.filter((_, i) => selected.includes(String(i)));
    }
    const review = beginReview(candidates, roots);
    if (interactive && prompt.interactive && !flags.overwrite) {
      // Rebuild the queue only when a group or a skip changes the remaining selection.
      let pending = review.questions().reverse();
      while (pending.length) {
        const { id, component, file } = pending.pop()!;
        const choice = yield* chooseFile(
          file,
          component.item.name + " from " + component.source,
          pending.length + 1,
        );
        if (choice === "group") {
          const decisions = yield* chooseGroup(review.questions());
          for (const decision of decisions ?? []) review.decide(decision);
          pending = review.questions().reverse();
          continue;
        }
        const removed = review.decide({
          id,
          choice: choice === "skip" ? "skip-component" : choice,
        });
        if (removed?.length) {
          pending = review.questions().reverse();
          yield* prompt.warn("Skipped updates: " + removed.map((c) => c.item.name).join(", "));
        }
      }
    }
    const answers =
      flags.guidedUpdate && interactive && prompt.interactive
        ? yield* chooseDocuments(flags.cwd, session.previous, review)
        : undefined;
    const pending = yield* finishInstallation(
      flags,
      session,
      review.changes(),
      review.decisions,
      answers,
    );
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
