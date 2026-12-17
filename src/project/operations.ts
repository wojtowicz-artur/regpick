import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { Decision } from "@/engine/review.js";
import { ConfigTag } from "@/configuration/port.js";
import type { ProjectContext } from "@/projectOptions.js";
import { registryLayer } from "@/registryLayer.js";
import { removalPlanId, trackingPlanId } from "./approval.js";
import type { Operation } from "./contract.js";
import { trackingForProject, removalForProject } from "./read.js";
import { replayInstallation, installationInput, type Resume } from "./replay.js";

// Both the reader and the writer rebuild the same operation. Keep private
// snapshots, file contents and executable configuration on this side of the API.
export const planOperation = (
  context: ProjectContext,
  request: Operation,
  answers: readonly Decision[],
  resume?: Resume,
  diff = false,
) =>
  Effect.gen(function* () {
    const { cwd, offline, signal } = context;
    const metadata = { answers: [], execution: { kind: "none", commands: [] } } as const;
    if ((request.kind === "track" || request.kind === "remove") && (answers.length || resume))
      return yield* new ValidationError({
        message: "Tracking and removal cannot accept file answers.",
      });
    if (request.kind === "remove") {
      const pending = yield* removalForProject({
        flags: { cwd, registry: request.registry, components: [...new Set(request.components)] },
      });
      const planId = removalPlanId(request, pending);
      return { kind: "remove", status: "ready", planId, pending, ...metadata } as const;
    }
    if (request.kind === "track") {
      const pending = yield* trackingForProject(
        {
          source: request.registry,
          flags: {
            cwd,
            offline,
            diff,
            components: [...new Set(request.components)],
            portable: request.portable,
            from: request.from,
          },
        },
        signal,
      );
      const { result } = pending;
      if (result.status === "unverified")
        return { kind: "track", status: "blocked", pending } as const;
      if (result.status === "already_tracked")
        return { kind: "track", status: "unchanged", pending } as const;
      const planId = trackingPlanId(request, pending);
      return { kind: "track", status: "ready", planId, pending, ...metadata } as const;
    }
    const input = installationInput(context, request, diff);
    return yield* Effect.gen(function* () {
      const result = yield* replayInstallation(request, input, answers, resume);
      if (result.status === "stale") return result;
      if (result.status === "needs_decision") return { ...result, request };
      if (result.status === "unchanged") return { ...result, kind: request.kind };
      return {
        ...result,
        kind: request.kind,
        allowOutside: (yield* ConfigTag).install.allowOutsideProject,
        saveBase: !!input.saveBase,
        planId: result.pending.planId,
        execution: result.pending.executionPlan.packages,
      };
    }).pipe(Effect.provide(registryLayer(context, signal)));
  });
