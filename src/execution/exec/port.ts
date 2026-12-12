import { Context, Effect } from "effect";
import type { InstallError } from "@/core/errors.js";
import type { InstallCommand } from "@/domain/models/plan.js";

export class ExecPort extends Context.Tag("ExecPort")<
  ExecPort,
  {
    installPackages(
      cwd: string,
      commands: readonly InstallCommand[],
    ): Effect.Effect<void, InstallError>;
  }
>() {}
