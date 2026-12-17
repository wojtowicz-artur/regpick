import { Effect } from "effect";
import type { PackIntent } from "@/domain/models/intent.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel, terminalField } from "@/interfaces/terminal.js";
import { packRegistry } from "@/workflows/pack.js";

export const pack = Effect.fnUntraced(function* (intent: PackIntent) {
  const { output, count, build } = yield* packRegistry(intent);
  const prompt = yield* PromptPort;
  yield* prompt.success("Packed " + countLabel(count, "item") + " to " + terminalField(output));
  if (!build) return;
  if (build.checked < build.total)
    yield* prompt.info(
      "Selected " +
        build.checked +
        " of " +
        build.total +
        " registry items including dependencies.",
    );
  yield* prompt.info("Candidate SHA-256: " + build.candidateId);
  if (build.externalDependencies.length)
    yield* prompt.info(
      "External dependencies are not included: " +
        build.externalDependencies.map(terminalField).join(", "),
    );
});
