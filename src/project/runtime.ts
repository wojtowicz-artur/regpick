import { Cause, Effect, Exit } from "effect";
import { toAppError, UserCancelled, type AppError } from "@/core/errors.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import type { FileSystemPort } from "@/execution/fs/port.js";
import { failureResult } from "@/interfaces/result.js";
import type { ProjectContext } from "@/projectOptions.js";
import type { RegpickFailure } from "@/sdk/client.js";

export async function runProject<A>(
  context: ProjectContext,
  program: () => Effect.Effect<A, AppError, FileSystemPort>,
): Promise<A | RegpickFailure> {
  const { signal } = context;
  const cancelled = () => new UserCancelled({ message: "Operation cancelled." });
  try {
    if (signal?.aborted) throw cancelled();
    const exit = await Effect.runPromiseExit(
      program().pipe(Effect.provide(createNodeFileSystemLive())),
      { signal },
    );
    if (Exit.isFailure(exit)) throw signal?.aborted ? cancelled() : Cause.squash(exit.cause);
    return exit.value;
  } catch (error) {
    return failureResult(toAppError(error));
  }
}
