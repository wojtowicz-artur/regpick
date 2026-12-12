import { Context, type Effect } from "effect";
import type { AppError } from "@/core/errors.js";

export type ConfigTarget = {
  filePath: string;
  exists: boolean;
  write: Effect.Effect<void, AppError>;
};

export class InitConfigPort extends Context.Tag("InitConfigPort")<
  InitConfigPort,
  { prepare(cwd: string): Effect.Effect<ConfigTarget, AppError> }
>() {}
