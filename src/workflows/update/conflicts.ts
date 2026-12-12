import { Effect } from "effect";
import { stripVTControlCharacters } from "node:util";
import { UserCancelled } from "@/core/errors.js";
import type { ComponentChange, FileChange } from "@/domain/changeSet.js";
import {
  resolveUpdateFiles,
  selectUpdateScope,
  type ConflictChoice,
} from "@/domain/updateChanges.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { fileDiff } from "../diff.js";
import { describeFile } from "../merge.js";

const chooseFile = (file: FileChange, component: string) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    while (true) {
      const choice = yield* prompt.select({
        message: stripVTControlCharacters(`Conflict in ${describeFile(file)} (${component})`),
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
      yield* prompt.log(
        stripVTControlCharacters(patch ?? "Diff too large. Review this file separately."),
      );
    }
  });

export const reviewUpdateConflicts = (
  candidates: ComponentChange[],
  roots: ComponentChange[],
  selected: ComponentChange[],
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const skipped = new Set<ComponentChange>();
    const reviewed = new Map<ComponentChange, ComponentChange>();
    let pending = new Set(selected);
    // Review consumers first. Skipping one can eliminate its new dependencies.
    for (const change of [...selected].reverse()) {
      if (!change.changed || !pending.has(change)) continue;
      const choices = new Map<FileChange, ConflictChoice>();
      const component = `${change.item.name} from ${change.source}`;
      for (const file of change.files) {
        if (file.action !== "conflict") continue;
        const choice = yield* chooseFile(file, component);
        if (choice === "skip") {
          skipped.add(change);
          const remaining = new Set(selectUpdateScope(candidates, roots, skipped));
          const removed = [...pending].filter((item) => item.changed && !remaining.has(item));
          yield* prompt.warn(
            stripVTControlCharacters(
              "Skipped updates: " + removed.map((item) => item.item.name).join(", "),
            ),
          );
          pending = remaining;
          break;
        }
        choices.set(file, choice);
      }
      if (pending.has(change) && choices.size) {
        reviewed.set(change, resolveUpdateFiles(change, choices));
      }
    }
    return [...pending].map((change) => reviewed.get(change) ?? change);
  });
