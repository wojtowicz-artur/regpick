import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import type { AddFlags, DependencyPlan, InstallCommand } from "@/domain/models/index.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { planInstallCommands } from "@/shell/packageManagers/strategy.js";
import { resolvePackageManager } from "@/shell/packageManagers/resolver.js";

export const approveDependencies = (plan: DependencyPlan, flags: AddFlags) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const config = yield* ConfigTag;
    const prompt = yield* PromptPort;
    const { dependencies, devDependencies } = plan;
    let installCommands: InstallCommand[] = [];
    if (dependencies.length || devDependencies.length) {
      const manager = yield* resolvePackageManager(
        flags.cwd,
        config.install.packageManager,
        { fs },
        config,
      );
      const confirmed =
        flags.yes ||
        (yield* prompt.confirmDependencyInstall(dependencies, devDependencies, manager));
      if (confirmed) installCommands = yield* planInstallCommands(manager, plan, config);
    }
    return installCommands;
  });
