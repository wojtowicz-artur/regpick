import { PluginError } from "@/core/errors.js";
import type { RegpickConfig } from "@/domain/models/index.js";
import { Effect } from "effect";
import { getAllPackageManagerPlugins } from "./strategy.js";

type MinimalRuntime = {
  fs: { existsSync(path: string): boolean };
};

export function resolvePackageManager(
  cwd: string,
  configured: string | undefined,
  runtime: MinimalRuntime,
  config?: RegpickConfig,
): Effect.Effect<string, PluginError> {
  return Effect.gen(function* () {
    if (configured && configured !== "auto") {
      return configured;
    }

    const plugins = getAllPackageManagerPlugins(config);

    for (const plugin of plugins) {
      const isDetected = yield* Effect.tryPromise({
        try: async () => {
          const result = await plugin.detect(cwd, runtime.fs);
          if (typeof result !== "boolean") throw new Error("Expected a boolean detection result.");
          return result;
        },
        catch: (cause) =>
          new PluginError({ message: `Failed to detect package manager ${plugin.name}`, cause }),
      });

      if (isDetected) {
        return plugin.name;
      }
    }

    return "npm";
  });
}
