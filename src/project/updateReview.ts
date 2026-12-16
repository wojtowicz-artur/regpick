import { Effect } from "effect";
import { ValidationError, type AppError } from "@/core/errors.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { Conflict, Decision } from "@/engine/review.js";
import type { openReview } from "./installation.js";

type Review = ReturnType<typeof openReview>;
export type FileQuestion = Conflict;
export type DocumentQuestion = Effect.Success<ReturnType<Review["documents"]>>[number];

export type UpdateChoices<R> = {
  roots?: (updates: readonly ComponentChange[]) => Effect.Effect<ComponentChange[], AppError, R>;
  files?: {
    choose: (
      question: FileQuestion,
      remaining: number,
    ) => Effect.Effect<Decision["choice"] | "group", AppError, R>;
    group: (
      questions: readonly FileQuestion[],
    ) => Effect.Effect<readonly Decision[] | undefined, AppError, R>;
  };
  document?: (
    question: DocumentQuestion,
  ) => Effect.Effect<"local" | "registry" | { skip: string }, AppError, R>;
  skipped: (removed: readonly ComponentChange[]) => Effect.Effect<void, never, R>;
};

export const reviewFiles = <R>(review: Review, choices: UpdateChoices<R>) =>
  Effect.gen(function* () {
    if (!choices.files) return;
    // Keep individual answers linear. Groups and skips invalidate the queue.
    let pending = review.questions().reverse();
    while (pending.length) {
      const question = pending.pop()!;
      const choice = yield* choices.files.choose(question, pending.length + 1);
      if (choice === "group") {
        const decisions = yield* choices.files.group(review.questions());
        for (const decision of decisions ?? []) yield* review.answer(decision);
        pending = review.questions().reverse();
        continue;
      }
      const removed = yield* review.answer({ id: question.id, choice });
      if (removed.length) {
        pending = review.questions().reverse();
        yield* choices.skipped(removed);
      }
    }
  });

export const reviewDocuments = <R>(review: Review, choices: UpdateChoices<R>) =>
  Effect.gen(function* () {
    if (!choices.document) return;
    // Skipping an owner can invalidate every earlier document answer.
    reviewScope: while (true) {
      const answers = new Map<string, "local" | "registry">();
      const questions = yield* review.documents();
      for (const question of questions) {
        const choice = yield* choices.document(question);
        if (typeof choice === "object") {
          const skipped = question.owners.find(({ owner }) => owner === choice.skip);
          if (!skipped) return yield* new ValidationError({ message: "Inactive document owner." });
          yield* choices.skipped(review.skip(skipped.change));
          continue reviewScope;
        }
        if (choice === "local" ? !question.allowLocal : !question.allowRegistry)
          return yield* new ValidationError({ message: "Unavailable document conflict answer." });
        answers.set(question.id, choice);
      }
      return answers;
    }
  });
