import { Effect, Schema as S } from "effect";
import path from "node:path";
import { InstallError } from "@/core/errors.js";
import type { DependencyPlan, InstallCommand, RegpickConfig } from "@/domain/models/index.js";
import type { PackageManagerPlugin } from "@/sdk/index.js";

function builtIn(name: string, verb: "add" | "install", lockfiles: string[]): PackageManagerPlugin {
  return {
    type: "package-manager",
    name,
    lockfiles,
    detect: (cwd, fs) => lockfiles.some((file) => fs.existsSync(path.join(cwd, file))),
    buildInstallCommands: (deps, devDeps) => {
      const commands: InstallCommand[] = [];
      if (deps.length) commands.push({ command: name, args: [verb, ...deps] });
      if (devDeps.length) commands.push({ command: name, args: [verb, "-D", ...devDeps] });
      return commands;
    },
  };
}

const builtIns = [
  builtIn("npm", "install", ["package-lock.json"]),
  builtIn("yarn", "add", ["yarn.lock"]),
  builtIn("pnpm", "add", ["pnpm-lock.yaml"]),
  builtIn("bun", "add", ["bun.lockb", "bun.lock"]),
];

export function getAllPackageManagerPlugins(config?: RegpickConfig): PackageManagerPlugin[] {
  const custom = (config?.plugins ?? []).filter(
    (plugin): plugin is PackageManagerPlugin =>
      typeof plugin !== "string" && plugin.type === "package-manager",
  );
  return [...custom, ...builtIns.filter((pm) => !custom.some(({ name }) => name === pm.name))];
}

export function getPackageManagerPlugin(name: string, config?: RegpickConfig) {
  return getAllPackageManagerPlugins(config).find((plugin) => plugin.name === name);
}

const argument = S.String.check(S.makeFilter((value) => !value.includes("\0")));
const decodeCommands = S.decodeUnknownSync(
  S.mutable(
    S.Array(
      S.Struct({
        command: argument.check(S.isNonEmpty(), S.isTrimmed()),
        args: S.mutable(S.Array(argument)),
      }),
    ),
  ),
);

export function planInstallCommands(
  manager: string,
  { dependencies, devDependencies }: DependencyPlan,
  config: RegpickConfig,
): Effect.Effect<InstallCommand[], InstallError> {
  const plugin = getPackageManagerPlugin(manager, config);
  if (!plugin) {
    return Effect.fail(
      new InstallError({ message: `Package manager plugin not found for ${manager}` }),
    );
  }
  // Registry entries supply package specs. Flags belong to the selected manager.
  for (const spec of [...dependencies, ...devDependencies]) {
    const value = spec.trim();
    if (!value || value.startsWith("-") || spec.includes("\0") || /[\r\n]/.test(spec)) {
      return Effect.fail(
        new InstallError({ message: "Invalid dependency specification in registry" }),
      );
    }
  }
  return Effect.try({
    try: () => decodeCommands(plugin.buildInstallCommands([...dependencies], [...devDependencies])),
    catch: (cause) =>
      new InstallError({
        message: `Cannot prepare installation commands for ${manager}`,
        cause,
      }),
  });
}
