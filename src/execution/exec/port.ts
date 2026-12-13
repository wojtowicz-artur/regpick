import { Context, Effect } from "effect";
import type { InstallError } from "@/core/errors.js";
import type { InstallCommand } from "@/sdk/PackageManagerPlugin.js";

export class ExecPort extends Context.Service<
  ExecPort,
  {
    installPackages(
      cwd: string,
      commands: readonly InstallCommand[],
    ): Effect.Effect<void, InstallError>;
  }
>()("ExecPort") {}
