import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { TrackIntent } from "@/domain/models/intent.js";
import type { TrackingPlan } from "@/project/track.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { writeTracking } from "@/writer/track.js";
export const applyTracking = ({ flags: { cwd, yes } }: TrackIntent, pending: TrackingPlan) =>
  Effect.gen(function* () {
    const { result, next, changes } = pending;
    const prompt = yield* PromptPort;
    if (result.status === "unverified")
      return yield* new ValidationError({
        message:
          "Could not verify every original. Supply the installation commit and matching registry files. Nothing was tracked.",
      });
    if (!next) return yield* prompt.info("The selected files are already tracked.");
    if (
      !yes &&
      !(yield* prompt.confirm({
        message: "Save the verified registry originals and lock records?",
        initialValue: false,
      }))
    )
      return yield* new UserCancelled({ message: "Tracking cancelled." });
    yield* writeTracking(cwd, pending);
    yield* prompt.success("Tracking " + countLabel(changes.length, "component") + ".");
  });
