import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { beginReview, type Conflict, type Decision } from "@/engine/review.js";
import { validateUpdateSelection } from "@/domain/selection.js";
import { fileDiff } from "@/workflows/diff.js";
import { fingerprint } from "./approval.js";
import { finishInstallation, type InstallationInput } from "./installation.js";
import type { Operation } from "./contract.js";
import { loadAdd } from "./add.js";
import { loadUpdate } from "./update.js";

export type Resume = {
  draftId: string;
  answers: readonly Decision[];
};

export function fileQuestion({ id, component, file }: Conflict) {
  return {
    id,
    component: component.item.name,
    source: component.source,
    path: file.path,
    ...(file.mergeIssue && { issue: file.mergeIssue }),
  };
}

export const startReview = (
  request: Extract<Operation, { kind: "add" | "update" }>,
  input: InstallationInput,
) =>
  Effect.gen(function* () {
    const { kind } = request;
    const { diff: _diff, ...options } = input;
    const session =
      kind === "update"
        ? yield* loadUpdate(input)
        : yield* loadAdd({ source: request.registry, flags: input });
    if ("reason" in session) return session;
    const review = beginReview(session.candidates, session.selectedRoots, kind);
    const draftId = () =>
      fingerprint({
        format: kind === "add" ? "regpick.add.draft.v1" : "regpick.draft.v1",
        ...(session.kind === "add" && { skipped: session.skippedInputs }),
        options,
        answers: review.decisions,
        previous: session.lockHash,
        candidates: session.candidates.map((c) => ({
          source: c.source,
          record: c.record,
          detached: c.detached,
          files: c.files.map((f) => [f.path, f.before, f.hash, f.action, f.mergeIssue]),
        })),
      });
    return { session, review, draftId };
  });

// Rebuild the graph from trusted inputs on every call. Nothing returned by
// the UI can supply a file, command, package declaration or registry item.
export const replayInstallation = (
  request: Extract<Operation, { kind: "add" | "update" }>,
  input: InstallationInput,
  previousAnswers: readonly Decision[],
  resume?: Resume,
) =>
  Effect.gen(function* () {
    const started = yield* startReview(request, input);
    if ("reason" in started) {
      if (resume || previousAnswers.length) return { status: "stale" } as const;
      return { status: "unchanged", pending: started } as const;
    }
    const { session, review, draftId } = started;
    for (const answer of previousAnswers)
      if (!review.decide(answer)) return { status: "stale" } as const;
    if (resume) {
      if (draftId() !== resume.draftId) return { status: "stale" } as const;
      for (const answer of resume.answers)
        if (!review.decide(answer))
          return yield* new ValidationError({
            message: "Unknown, duplicate or inactive conflict answer.",
          });
    }
    const remaining = review.questions();
    if (remaining.length) {
      const questions = yield* Effect.forEach(remaining, (question) =>
        Effect.gen(function* () {
          return {
            ...fileQuestion(question),
            ...(input.diff && { diff: yield* fileDiff(question.file) }),
          };
        }),
      );
      return {
        status: "needs_decision",
        draftId: draftId(),
        answers: review.decisions,
        questions,
      } as const;
    }
    const pending = yield* finishInstallation(input, session, review.changes(), review.decisions);
    if ("reason" in pending) return { status: "unchanged", pending } as const;
    if (!("planId" in pending))
      return yield* new ValidationError({ message: "Candidates are read-only." });
    return { status: "ready", pending, answers: review.decisions } as const;
  });

export function installationInput(
  context: { cwd: string; offline: boolean },
  request: {
    registry?: string;
    components?: readonly string[];
    exclude?: readonly string[];
    merge?: boolean;
    overwrite?: boolean;
    portable?: boolean;
    saveBase?: boolean;
  },
  diff = false,
): InstallationInput {
  const components = [...new Set(request.components)];
  const exclude = [...new Set(request.exclude)];
  validateUpdateSelection(components, exclude, request);
  return {
    cwd: context.cwd,
    offline: context.offline,
    registry: request.registry,
    components,
    exclude,
    merge: request.merge,
    overwrite: request.overwrite,
    portable: request.portable,
    saveBase: !!(request.saveBase || request.merge || request.portable),
    diff,
  };
}
