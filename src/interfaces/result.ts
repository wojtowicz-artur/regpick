import { ValidationError, type AppError } from "@/core/errors.js";
import type { CommandResult } from "@/domain/models/results.js";
import type { RegpickFailure } from "@/sdk/client.js";
import type { RegpickResult } from "@/sdk/results.generated.js";

export const schemaVersion = 1;

export function commandResult<T extends CommandResult>(
  result: T,
): T & { readonly schemaVersion: typeof schemaVersion };
export function commandResult(result: CommandResult) {
  return { schemaVersion, ...result } as const satisfies RegpickResult;
}

// Never serialize a thrown cause, a stack or an arbitrary plugin payload.
export function failureResult(error: AppError): RegpickFailure {
  const info = { code: error._tag, message: error.message };
  const details = error instanceof ValidationError ? error.details : undefined;
  if (Array.isArray(details?.unverifiedComponents))
    return {
      schemaVersion,
      status: "error",
      error: { ...info, details: { unverifiedComponents: details.unverifiedComponents } },
    };
  if (Array.isArray(details?.conflicts))
    return {
      schemaVersion,
      status: "error",
      error: { ...info, details: { conflicts: details.conflicts } },
    };
  if (Array.isArray(details?.dependents))
    return {
      schemaVersion,
      status: "error",
      error: { ...info, details: { dependents: details.dependents } },
    };
  return { schemaVersion, status: "error", error: info };
}
