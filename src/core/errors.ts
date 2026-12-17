import { Cause, Data } from "effect";

export class ConfigError extends Data.TaggedError("ConfigError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class RegistryError extends Data.TaggedError("RegistryError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class InstallError extends Data.TaggedError("InstallError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class UserCancelled extends Data.TaggedError("UserCancelled")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly message: string;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;
}> {}

class RuntimeError extends Data.TaggedError("RuntimeError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class JsonError extends Data.TaggedError("JsonError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class NetworkError extends Data.TaggedError("NetworkError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class PluginError extends Data.TaggedError("PluginError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type AppError =
  | ConfigError
  | RegistryError
  | InstallError
  | UserCancelled
  | ValidationError
  | RuntimeError
  | FileSystemError
  | JsonError
  | NetworkError
  | PluginError;

export type AppErrorKind = AppError["_tag"];

export function appError(kind: AppErrorKind, message: string, cause?: unknown): AppError {
  switch (kind) {
    case "ConfigError":
      return new ConfigError({ message, cause });
    case "RegistryError":
      return new RegistryError({ message, cause });
    case "InstallError":
      return new InstallError({ message, cause });
    case "UserCancelled":
      return new UserCancelled({ message, cause });
    case "ValidationError":
      return new ValidationError({ message, cause });
    case "RuntimeError":
      return new RuntimeError({ message, cause });
    case "FileSystemError":
      return new FileSystemError({ message, cause });
    case "JsonError":
      return new JsonError({ message, cause });
    case "NetworkError":
      return new NetworkError({ message, cause });
    case "PluginError":
      return new PluginError({ message, cause });
  }
}

export const appErrorKinds = [
  "ConfigError",
  "RegistryError",
  "InstallError",
  "UserCancelled",
  "ValidationError",
  "RuntimeError",
  "FileSystemError",
  "JsonError",
  "NetworkError",
  "PluginError",
] as const satisfies readonly AppErrorKind[];
const appErrorTags = new Set<AppErrorKind>(appErrorKinds);

export function toAppError(error: unknown, fallbackKind: AppErrorKind = "RuntimeError"): AppError {
  if (
    error !== null &&
    typeof error === "object" &&
    "_tag" in error &&
    typeof error._tag === "string" &&
    "message" in error &&
    typeof error.message === "string" &&
    appErrorTags.has(error._tag as AppErrorKind)
  ) {
    return error as AppError;
  }

  if (error instanceof Error) {
    return appError(fallbackKind, error.message, error);
  }

  const message =
    error !== null && typeof error === "object" && "message" in error
      ? String(error.message)
      : String(error);

  return appError(fallbackKind, message, error);
}

export function operationError(cause: Cause.Cause<unknown>, signal?: AbortSignal): AppError {
  return signal?.aborted && Cause.hasInterruptsOnly(cause)
    ? new UserCancelled({ message: "Operation cancelled." })
    : toAppError(Cause.squash(cause));
}
