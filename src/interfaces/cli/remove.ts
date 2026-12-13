import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { RemoveIntent } from "@/domain/models/intent.js";
import type { Removal } from "@/project/remove.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { writeRemoval } from "@/writer/remove.js";

export const applyRemoval = ({ flags: { cwd, yes } }: RemoveIntent, pending: Removal) =>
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
    yield* writeRemoval(cwd, pending);
    yield* prompt.success(`Removed ${countLabel(pending.selected.length, "component")}.`);
  });
