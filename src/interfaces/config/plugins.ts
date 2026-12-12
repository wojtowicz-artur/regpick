import { Effect, Schema as S } from "effect";
import path from "node:path";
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
          // Resolve package names and relative paths from the consumer project.
          const { createJiti } = await import("jiti");
          const loader = createJiti(path.join(cwd, "package.json"));
          const module = await import(loader.esmResolve(plugin));
          return module.default ?? module.plugin ?? module;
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
  );
}
