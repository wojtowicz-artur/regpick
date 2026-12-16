import { Effect, Layer, Schema as S } from "effect";
import type { InstallationHistory } from "@/execution/history.js";
import { ConfigTag } from "./port.js";
import { ConfigError } from "@/core/errors.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import { JsonConfigSchema } from "@/domain/configModel.js";
import { readConfig } from "./loader.js";
import { loadPlugins } from "./plugins.js";

export const configurationLayer = (cwd: string, history?: InstallationHistory) =>
  Layer.effect(
    ConfigTag,
    Effect.gen(function* () {
      const { config } = yield* readConfig(cwd);
      const plugins = yield* loadPlugins(config.plugins, cwd);
      if (history?.has("regpick.json")) {
        // Only data affecting the original file layout may come from Git.
        const { resolve } = yield* Effect.tryPromise({
          try: async () =>
            S.decodeUnknownSync(JsonConfigSchema)(
              parseJsonText(decodeUtf8(await history.read("regpick.json"))),
            ),
          catch: () => new ConfigError({ message: "Cannot read historical regpick.json." }),
        });
        return { ...config, resolve, plugins };
      }
      return { ...config, plugins };
    }),
  );
