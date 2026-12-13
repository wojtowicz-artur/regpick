import { Effect, Schema as S } from "effect";
import { readProjectModule } from "./module.js";
import { appError } from "@/core/errors.js";
import { RegpickPluginSchema } from "@/domain/configModel.js";
import type { RegpickPlugin } from "@/sdk/index.js";

const decodePlugin = S.decodeUnknownEffect(RegpickPluginSchema);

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
              appError("PluginError", `Invalid plugin provided from module: ${plugin}`, cause),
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
          if (plugin.type !== "source" && plugin.type !== "file-transform") continue;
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
