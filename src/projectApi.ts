import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { runProject } from "@/project/runtime.js";
import { collectConflicts } from "@/project/conflicts.js";
import { decode, install, planInput, previewRequest } from "@/project/contract.js";
import { planOperation } from "@/project/operations.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { commandResult } from "@/interfaces/result.js";
import { previewUpdate } from "@/project/update.js";
import { installationInput } from "@/project/replay.js";
import type { ProjectContext } from "./projectOptions.js";
import { registryLayer } from "./registryLayer.js";
import type { RegpickFailure, RegpickResponse } from "./sdk/client.js";
import type { ConflictReview, ProjectPlan } from "./sdk/project.js";
import { previewInstallation } from "@/workflows/preview.js";

export function readConflicts(
  context: ProjectContext,
  input: unknown,
): Promise<ConflictReview | RegpickFailure> {
  return runProject(context, () => {
    const request = decode(install, input);
    return collectConflicts(request, installationInput(context, request)).pipe(
      Effect.provide(registryLayer(context, context.signal)),
      Effect.provideService(LockfilePort, LockfileService),
    );
  });
}

export function readPlan(context: ProjectContext, input: unknown): Promise<ProjectPlan> {
  return runProject(context, () => {
    const args = decode(planInput, input);
    const request = "draft" in args ? args.draft.replay.request : args.request;
    const answers = "draft" in args ? args.draft.replay.answers : [];
    const resume =
      "draft" in args
        ? {
            draftId: args.draft.draftId,
            answers: args.answers.flatMap((answer) =>
              "ids" in answer ? answer.ids.map((id) => ({ id, choice: answer.choice })) : [answer],
            ),
          }
        : undefined;
    return Effect.gen(function* () {
      const result = yield* planOperation(context, request, answers, resume, args.display.diff);
      if (result.status === "stale") return result;
      if (result.status === "needs_decision") {
        const { questions, draftId, answers, request } = result;
        return {
          status: result.status,
          questions,
          draftId,
          replay: { version: 1, request, answers },
        } as const;
      }
      if (result.status === "blocked")
        return { status: result.status, view: commandResult(result.pending.result) } as const;
      const preview =
        result.kind === "track"
          ? result.pending.result
          : result.kind === "remove"
            ? result.pending.inspection.result
            : yield* previewInstallation(result.kind, args.display, result.pending);
      const view = commandResult(preview);
      if (view.command !== request.kind) throw new Error("Unexpected project preview.");
      if (result.status === "unchanged") return { status: result.status, view } as const;
      return {
        status: result.status,
        view,
        execution: result.execution,
        ref: { version: 1, request, answers: result.answers, planId: result.planId },
      } as const;
    }).pipe(Effect.provideService(LockfilePort, LockfileService));
  });
}

// Candidate previews and the original planUpdate API use the same read-only
// path as CLI previews. Neither requires a prompt service or a project writer.
export function readUpdatePreview(
  context: ProjectContext,
  input: unknown,
  candidateRequired = false,
): Promise<RegpickResponse<"update">> {
  return runProject(context, () => {
    const request = decode(previewRequest, input);
    if ((candidateRequired && !request.candidate) || (request.candidate && !request.registry))
      throw new ValidationError({ message: "A candidate and registry are required." });
    const options = installationInput(context, request, request.diff);
    return previewUpdate({
      ...options,
      candidate: request.candidate,
      explain: request.explain,
      typecheck: request.typecheck,
    }).pipe(
      Effect.provide(registryLayer(context, context.signal)),
      Effect.provideService(LockfilePort, LockfileService),
      Effect.map((preview) => {
        const view = commandResult(preview);
        if (view.command !== "update") throw new Error("Expected an update preview.");
        return view;
      }),
    );
  });
}
