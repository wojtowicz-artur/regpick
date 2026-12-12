import { Effect, Schema as S } from "effect";
import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import { ConfigTag } from "@/core/context.js";
import type { AddFlags, DependencyPlan, InstallCommand } from "@/domain/models/index.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { planInstallCommands } from "@/shell/packageManagers/strategy.js";
import { resolvePackageManager } from "@/shell/packageManagers/resolver.js";

const declarations = S.optional(S.Record({ key: S.String, value: S.String }));
const packages = S.Struct({
  dependencies: declarations,
  devDependencies: declarations,
  optionalDependencies: declarations,
});

export const pendingPackages = (cwd: string, requested: DependencyPlan, checkVersions = true) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const file = path.join(cwd, "package.json");
    const declared = new Map<string, string>();
    if (yield* fs.pathExists(file)) {
      const data = yield* S.decodeUnknown(packages)(yield* fs.readJsonSync(file)).pipe(
        Effect.mapError(
          () => new ValidationError({ message: `Invalid package declarations in ${file}` }),
        ),
      );
      for (const group of [data.devDependencies, data.optionalDependencies, data.dependencies])
        for (const [name, version] of Object.entries(group ?? {})) declared.set(name, version);
    }
    function missing(spec: string) {
      // Keep arbitrary manager-specific specs intact. Only skip matching package declarations.
      const match = /^(@[^/\s]+\/[^@\s]+|[^@/\s]+)(?:@(.+))?$/.exec(spec);
      if (!match || !declared.has(match[1])) return true;
      return Boolean(checkVersions && match[2] && declared.get(match[1]) !== match[2]);
    }
    const dependencies = [...new Set(requested.dependencies.filter(missing))];
    const devDependencies = [
      ...new Set(
        requested.devDependencies.filter((spec) => missing(spec) && !dependencies.includes(spec)),
      ),
    ];
    return { dependencies, devDependencies };
  });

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
      else
        yield* prompt.warn(
          "Package installation skipped. Run regpick doctor to review undeclared dependencies.",
        );
    }
    return installCommands;
  });
