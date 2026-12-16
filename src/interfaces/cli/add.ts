import { Effect } from "effect";
import type { AddIntent } from "@/domain/models/index.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { planAdd, previewAdd } from "@/project/add.js";

export const previewCliAdd = (intent: AddIntent) =>
  Effect.flatMap(PromptPort, (prompt) =>
    previewAdd(intent, (items) => prompt.selectItems(items, intent)),
  );

export const planCliAdd = (intent: AddIntent) =>
  Effect.flatMap(PromptPort, (prompt) =>
    planAdd(intent, {
      choose: (items) => prompt.selectItems(items, intent),
      review: {
        resolveConflicts: (conflicts, policy) => prompt.resolveConflicts(conflicts, policy),
        confirmInstall: (approved) =>
          Effect.gen(function* () {
            if (intent.flags.autoBase)
              yield* prompt.info(
                "Regpick will save private originals in your user cache for future merges. Cancel and use --no-save-base to opt out.",
              );
            yield* prompt.confirmInstall(approved);
          }),
      },
    }),
  );
