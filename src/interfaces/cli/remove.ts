import type { RemovalResult } from "@/domain/models/results.js";
import { showDocumentChanges } from "./preview.js";
import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { RemoveIntent } from "@/domain/models/intent.js";
import type { Removal } from "@/project/remove.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalField } from "@/interfaces/terminal.js";

export const confirmRemoval = ({ flags: { yes } }: RemoveIntent, pending: Removal) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (!yes) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message:
            "Review remove --dry-run, then use --yes to remove components in a non-interactive terminal.",
        });
      const confirmed = yield* prompt.confirm({
        message: "Remove the selected components and delete only the files marked for deletion?",
        initialValue: false,
      });
      if (!confirmed) return yield* new UserCancelled({ message: "Removal cancelled." });
    }
    return () => prompt.success(`Removed ${countLabel(pending.selected.length, "component")}.`);
  });

export const showRemovalPlan = Effect.fnUntraced(function* (result: RemovalResult) {
  const prompt = yield* PromptPort;
  for (const component of result.components) {
    yield* prompt.log(
      `Remove ${terminalField(component.name)} (${terminalField(component.source ?? "unknown registry")})`,
    );
    for (const file of component.files)
      yield* prompt.log(`  ${file.action.padEnd(14)} ${terminalField(file.path)}`);
  }
  yield* showDocumentChanges(result);
  yield* prompt.info("Packages and unselected components will stay installed.");
});
