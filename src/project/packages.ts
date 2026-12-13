import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { DependencyPlan } from "@/domain/models/plan.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { resolvePackageManager } from "@/execution/packageManagers/resolver.js";
import { planInstallCommands } from "@/execution/packageManagers/strategy.js";
import { ConfigTag } from "@/interfaces/config/port.js";

export type PackageExecution = Effect.Success<ReturnType<typeof preparePackages>>;

// Materialize commands once. The writer uses the same arguments that were
// fingerprinted, even for custom managers with non-deterministic callbacks.
export const preparePackages = (
  plan: DependencyPlan,
  options: { cwd: string; offline?: boolean },
) =>
  Effect.gen(function* () {
    if (!plan.dependencies.length && !plan.devDependencies.length)
      return { kind: "none", commands: [] } as const;
    if (options.offline) return { kind: "offline", commands: [] } as const;
    const fs = yield* FileSystemPort;
    const config = yield* ConfigTag;
    const manager = yield* resolvePackageManager(
      options.cwd,
      config.install.packageManager,
      { fs },
      config,
    );
    const planned = yield* planInstallCommands(manager, plan, config);
    if (!planned.length)
      return yield* new ValidationError({
        message: "The package manager returned no commands for required packages.",
      });
    const commands = planned.map(({ command, args }) => ({ command, args: [...args] }));
    return { kind: "install", manager, commands } as const;
  });
