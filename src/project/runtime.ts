import { Effect, Exit } from "effect";
import { operationError, toAppError, UserCancelled, type AppError } from "@/core/errors.js";
import { ProjectLive, type ProjectServices } from "@/execution/projectLayer.js";
import { failureResult } from "@/interfaces/result.js";
import type { ProjectContext } from "@/projectOptions.js";
import type { RegpickFailure } from "@/sdk/client.js";

export async function runProject<A>(
  context: ProjectContext,
  program: () => Effect.Effect<A, AppError, ProjectServices>,
): Promise<A | RegpickFailure> {
  const { signal } = context;
  const cancelled = () => new UserCancelled({ message: "Operation cancelled." });
  try {
    if (signal?.aborted) throw cancelled();
    const exit = await Effect.runPromiseExit(program().pipe(Effect.provide(ProjectLive)), {
      signal,
    });
    if (Exit.isFailure(exit)) return failureResult(operationError(exit.cause, signal));
    return exit.value;
  } catch (error) {
    return failureResult(toAppError(error));
  }
}
