import { Effect, Schema as S } from "effect";
import { readProjectModule } from "./module.js";
import { appError } from "@/core/errors.js";
import {
  configOptions,
  RegpickPluginSchema,
  reservedManagers,
  validPlugin,
} from "@/domain/configModel.js";
import type { RegpickPlugin } from "@/sdk/index.js";

export function pluginMigration(value: unknown) {
  if (!value || typeof value !== "object" || !("type" in value)) return;
  switch (value.type) {
    case "transform":
      return "The transform hook was removed. Use defineTransform with { content, path, component }.";
    case "registry-adapter":
      return "External registry-adapter hooks were removed. Use defineSource with inline file content.";
    case "path-resolver":
      return "The path-resolver hook was removed. Use file.target or resolve.targets.";
    case "package-manager":
      if (validPlugin(value)) return;
      if ("name" in value && typeof value.name === "string" && reservedManagers.has(value.name))
        return "Choose a custom package manager name. auto, npm, pnpm, yarn and bun are reserved.";
      return "Package managers require apiVersion 1, name, version, detect and buildInstallCommands. Remove lockfiles and check them in detect.";
  }
}

const decodePlugin = S.decodeUnknownEffect(RegpickPluginSchema, configOptions);

export function loadPlugins(configured: readonly (string | RegpickPlugin)[], cwd: string) {
  return Effect.forEach(
    configured,
    (plugin) => {
      // Inline plugins have already been checked when decoding the config.
      if (typeof plugin !== "string") return Effect.succeed(plugin);

      return Effect.tryPromise({
        try: async (): Promise<unknown> => {
          const module = await readProjectModule(cwd, plugin);
          return module && typeof module === "object" && "plugin" in module
            ? module.plugin
            : module;
        },
        catch: (cause) => appError("PluginError", `Failed to load plugin module: ${plugin}`, cause),
      }).pipe(
        Effect.flatMap((value) =>
          decodePlugin(value).pipe(
            Effect.mapError((cause) =>
              appError(
                "PluginError",
                `Invalid plugin provided from module: ${plugin}. ${pluginMigration(value) ?? "Check the plugin type, version and methods."}`,
                cause,
              ),
            ),
          ),
        ),
      );
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.flatMap((plugins) =>
      Effect.gen(function* () {
        const schemes = new Set<string>();
        const names = new Set<string>();
        for (const plugin of plugins) {
          if (plugin.type === "source") {
            if (schemes.has(plugin.scheme))
              return yield* appError("PluginError", `Duplicate source scheme: ${plugin.scheme}`);
            schemes.add(plugin.scheme);
          }
          if (names.has(plugin.name))
            return yield* appError("PluginError", `Duplicate extension: ${plugin.name}`);
          names.add(plugin.name);
        }
        return plugins;
      }),
    ),
  );
}
