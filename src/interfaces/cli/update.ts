import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { FileQuestion, DocumentQuestion } from "@/project/updateReview.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import { changedPlan, matchesPlan } from "@/project/approval.js";
import { planUpdate } from "@/project/update.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalLabel } from "@/interfaces/terminal.js";
import { fileDiff } from "@/workflows/diff.js";
import { describeFile } from "@/workflows/merge.js";

const chooseFile = ({ file, component: { item, source } }: FileQuestion, remaining: number) =>
  Effect.gen(function* () {
    const component = item.name + " from " + source;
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
        return choice === "skip" ? ("skip-component" as const) : choice;
      if (choice !== "diff") return yield* new UserCancelled({ message: "Update cancelled." });
      const patch = yield* fileDiff(file);
      yield* prompt.log(patch ?? "Diff too large. Review this file separately.");
    }
  });

const chooseGroup = (questions: readonly FileQuestion[]) =>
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

const chooseDocument = ({
  conflict,
  local,
  incoming,
  missingParent,
  allowLocal,
  allowRegistry,
  owners,
}: DocumentQuestion) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const key =
      conflict.kind === "css-variable" ? conflict.selector + " " + conflict.name : conflict.pointer;
    yield* prompt.info(
      terminalLabel(`${conflict.path} · ${key} · Owners: ${conflict.owners.join(", ")}`),
    );
    if (!allowLocal)
      yield* prompt.warn("Owners require different values. Select compatible updates together.");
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
        ...(allowLocal
          ? [
              {
                value: "local",
                label: local === undefined ? "Keep missing" : "Keep local value",
                hint: "Leave this member unmanaged",
              },
            ]
          : []),
        ...(allowRegistry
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
    if (skipped) return { skip: skipped.owner };
    if (choice === "local" || choice === "registry") return choice;
    return yield* new UserCancelled({ message: "Update cancelled." });
  });

const chooseRoots = (updates: readonly ComponentChange[], guided?: boolean) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (!prompt.interactive)
      return yield* new ValidationError({
        message: "Select updates by name or use --all or --yes in a non-interactive terminal.",
      });
    if (guided) {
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
        ...(guided && {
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
    return updates.filter((_, i) => selected.includes(String(i)));
  });

export const planCliUpdate = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    if (flags.candidate)
      return yield* new ValidationError({ message: "Candidates are read-only." });
    const prompt = yield* PromptPort;
    const interactive = !flags.all && !flags.yes && !flags.expectPlan;
    const pending = yield* planUpdate(
      { ...flags, diff: false },
      interactive
        ? {
            roots: (updates) => chooseRoots(updates, flags.guidedUpdate),
            files:
              prompt.interactive && !flags.overwrite
                ? { choose: chooseFile, group: chooseGroup }
                : undefined,
            document: prompt.interactive && flags.guidedUpdate ? chooseDocument : undefined,
            skipped: (removed) =>
              prompt.warn(
                terminalLabel("Skipped updates: " + removed.map((c) => c.item.name).join(", ")),
              ),
          }
        : undefined,
    );
    if (flags.expectPlan) {
      if (!matchesPlan(flags.expectPlan, pending)) return yield* changedPlan();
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
