import { Effect } from "effect";
import { matchesPlan } from "@/project/approval.js";
import type { reference } from "@/project/contract.js";
import { planOperation } from "@/project/operations.js";
import type { ProjectContext } from "@/projectOptions.js";
import { withWriteSession } from "@/transactions/session.js";
import { applyOperation } from "./apply.js";

export const applyReviewed = (
  context: ProjectContext,
  ref: typeof reference.Type,
  packages: "allow" | "deny",
) =>
  withWriteSession(
    context.cwd,
    { pending: Effect.succeed({ status: "recovery_required" } as const) },
    Effect.gen(function* () {
      const result = yield* planOperation(context, ref.request, ref.answers);
      if (result.status !== "ready" || !matchesPlan(ref.planId, result))
        return { status: "stale" } as const;
      const operation =
        result.kind === "track" || result.kind === "remove" ? result : { ...result, packages };
      const failure = yield* applyOperation(operation).pipe(
        Effect.catchTag("InstallError", (error) =>
          Effect.succeed({ status: "packages_failed", planId: ref.planId, error } as const),
        ),
      );
      if (failure) return failure;
      return {
        status: "applied",
        planId: ref.planId,
        packages:
          result.execution.kind === "install"
            ? "installed"
            : result.execution.kind === "offline"
              ? "deferred"
              : "none",
      } as const;
    }),
  );
