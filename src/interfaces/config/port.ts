import { Context, type Effect } from "effect";
import type { AppError } from "@/core/errors.js";
import type { ResolvedRegpickConfig } from "@/domain/configModel.js";

export class ConfigTag extends Context.Service<ConfigTag, ResolvedRegpickConfig>()(
  "RegpickConfig",
) {}

export type ConfigTarget = {
  filePath: string;
  exists: boolean;
  write: Effect.Effect<void, AppError>;
};

export class InitConfigPort extends Context.Service<
  InitConfigPort,
  { prepare(cwd: string): Effect.Effect<ConfigTarget, AppError> }
>()("InitConfigPort") {}
