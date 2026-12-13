import { Context, Effect } from "effect";
import type { InstallError } from "@/core/errors.js";
import type { PackageExecution } from "@/sdk/project.js";

type Install = Extract<PackageExecution, { kind: "install" }>;

export class ExecPort extends Context.Service<
  ExecPort,
  {
    installPackages(cwd: string, commands: Install["commands"]): Effect.Effect<void, InstallError>;
  }
>()("ExecPort") {}
