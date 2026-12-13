import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { Decision } from "@/engine/review.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import type { ProjectContext } from "@/projectOptions.js";
import { registryLayer } from "@/registryLayer.js";
import { deletionBackups, stylesheetInputs } from "@/engine/executionPlan.js";
import { fingerprint } from "./approval.js";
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
      const { result, root, snapshots } = pending.inspection;
      const planId = fingerprint({
        format: "regpick.remove.v1",
        request,
        previous: pending.lockHash,
        next: pending.next,
        inspection: { result, root, snapshots, backups: deletionBackups(pending.executionPlan) },
        ...stylesheetInputs(pending.executionPlan),
      });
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
      const { result, previous, config, candidates } = pending;
      if (result.status === "unverified")
        return { kind: "track", status: "blocked", pending } as const;
      if (result.status === "already_tracked")
        return { kind: "track", status: "unchanged", pending } as const;
      // The resolved Git object ID and local hashes are binding, even when a
      // different working copy would also qualify for metadata-only tracking.
      const planId = fingerprint({
        format: "regpick.track.v1",
        request,
        config,
        previous: previous.hash,
        commit: result.commit,
        ...stylesheetInputs(pending.executionPlan),
        components: result.components.map(({ files, ...component }) => ({
          ...component,
          files: files.map((file) => ({ ...file, diff: undefined })),
        })),
        candidates: candidates.map(({ record, files }) => ({
          record,
          files: files.map(({ path, before, hash }) => ({ path, before, hash })),
        })),
      });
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
        config: yield* ConfigTag,
        saveBase: !!input.saveBase,
        planId: result.pending.planId,
        execution: result.pending.executionPlan.packages,
      };
    }).pipe(Effect.provide(registryLayer(context, signal)));
  });
