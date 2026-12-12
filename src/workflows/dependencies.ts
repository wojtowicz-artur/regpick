import { Effect, Schema as S } from "effect";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { DependencyIssue } from "@/domain/models/results.js";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import type { AddFlags, DependencyPlan, InstallCommand } from "@/domain/models/index.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { planInstallCommands } from "@/execution/packageManagers/strategy.js";
import { resolvePackageManager } from "@/execution/packageManagers/resolver.js";

const declarations = S.optional(S.Record(S.String, S.String));
const packages = S.Struct({
  dependencies: declarations,
  devDependencies: declarations,
  optionalDependencies: declarations,
});

export function componentPackages(state: RegpickLockfile) {
  return Object.entries(state.components).map(([key, record]) => ({
    ...record,
    name: record.name ?? key,
  }));
}

export function describeDependency(issue: DependencyIssue) {
  const reason = {
    incompatible: "No compatible version found",
    ambiguous: "Cannot combine package manager specifications",
    unverified: "Cannot verify package manager specification",
  }[issue.reason];
  const lines = [`${reason} for ${issue.package}:`];
  if (issue.declared !== undefined) lines.push(`  Project: ${issue.declared}`);
  for (const { component, version, source } of issue.requirements)
    lines.push(`  ${component}: ${version ?? "*"}${source ? ` (${source})` : ""}`);
  return stripVTControlCharacters(lines.join("\n"));
}

export const readDeclaredPackages = (cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const file = path.join(cwd, "package.json");
    const declared = new Map<string, string>();
    if (yield* fs.pathExists(file)) {
      const data = yield* S.decodeUnknownEffect(packages)(yield* fs.readJsonSync(file)).pipe(
        Effect.mapError(
          () => new ValidationError({ message: `Invalid package declarations in ${file}` }),
        ),
      );
      for (const group of [data.devDependencies, data.optionalDependencies, data.dependencies])
        for (const [name, version] of Object.entries(group ?? {})) declared.set(name, version);
    }
    return declared;
  });

export const approveDependencies = (plan: DependencyPlan, flags: AddFlags) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const config = yield* ConfigTag;
    const prompt = yield* PromptPort;
    const { dependencies, devDependencies } = plan;
    let installCommands: InstallCommand[] = [];
    if (dependencies.length || devDependencies.length) {
      if (flags.offline) {
        yield* prompt.warn(
          "Offline mode skipped package installation. Run regpick doctor to review undeclared dependencies.",
        );
        return installCommands;
      }
      if (!flags.yes && !prompt.interactive)
        return yield* new ValidationError({
          message:
            "New packages require approval. Review the plan with --dry-run, then pass --yes to install them in a non-interactive terminal.",
        });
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
