import { appError, ConfigError, type AppError } from "@/core/errors.js";
import {
  DEFAULT_CONFIG,
  RegpickConfigSchema,
  configOptions,
  type RegpickConfig,
} from "@/domain/configModel.js";
import { decodeUtf8 } from "@/core/text.js";
import { configJson, packageSettings } from "./json.js";
import { pluginMigration } from "./plugins.js";
import { checkConfigFiles, configSources } from "./sources.js";
import { Context, Effect, Schema as S } from "effect";
import fs from "node:fs/promises";
import { readProjectModule } from "./module.js";
import path from "node:path";

// Validate each partial file before merging. unconfig otherwise drops invalid null fields.
const decodeInput = S.decodeUnknownSync(S.toEncoded(RegpickConfigSchema), configOptions);

function validateSource(input: unknown, file: string) {
  try {
    return decodeInput(input);
  } catch (cause) {
    if (input && typeof input === "object" && "plugins" in input && Array.isArray(input.plugins)) {
      for (const [index, plugin] of input.plugins.entries()) {
        const hint = pluginMigration(plugin);
        if (hint)
          throw new ConfigError({
            message: `Invalid config in ${file}, plugins[${index}]. ${hint}`,
          });
      }
    }
    throw new ConfigError({ message: `Invalid config in ${file}: ${String(cause)}` });
  }
}

async function readJsonSource(file: string, fromPackage = false) {
  const bytes = await fs.readFile(file);
  let input: unknown;
  try {
    const text = decodeUtf8(bytes);
    input = fromPackage ? packageSettings(text) : configJson(text).value;
  } catch {
    throw new ConfigError({
      message: `Invalid config in ${file}. Use strict UTF-8 JSON with unique keys in Regpick settings.`,
    });
  }
  return input === undefined ? undefined : validateSource(input, file);
}

const configFiles = {
  async parser(file: string) {
    const ext = path.extname(file);
    if (ext === ".json") {
      return readJsonSource(file);
    }
    return validateSource(await readProjectModule(path.dirname(file), file), file);
  },
  ...configSources,
};

// Scope isolated runs to built-in defaults even if TMPDIR is inside another project.
export const defaultsOnly = Context.Reference<boolean>("regpick/config/defaultsOnly", {
  defaultValue: () => false,
});

export function readConfig(
  cwd: string,
): Effect.Effect<{ config: RegpickConfig; configPath: string | null }, AppError> {
  return Effect.gen(function* () {
    if (yield* defaultsOnly) return { config: DEFAULT_CONFIG, configPath: null };
    const { config: loadedConfig, sources } = yield* Effect.tryPromise({
      try: async () => {
        const { createConfigLoader } = await import("unconfig");
        const loader = createConfigLoader<unknown>({
          sources: [
            configFiles,
            {
              files: "package.json",
              extensions: [],
              parser: (file: string) => readJsonSource(file, true),
            },
          ],
          defaults: DEFAULT_CONFIG,
          merge: true,
          cwd,
        });
        // Check the entire discovery list before evaluating any project module.
        checkConfigFiles(await loader.findConfigs());
        return loader.load();
      },
      catch: (e) =>
        e instanceof ConfigError ? e : appError("ConfigError", "Failed to load config", e),
    });

    const validConfig = yield* S.decodeUnknownEffect(
      RegpickConfigSchema,
      configOptions,
    )(loadedConfig).pipe(
      Effect.mapError((e) => appError("ConfigError", `Config validation failed: ${e.message}`)),
    );

    return {
      config: validConfig,
      configPath: sources[0] || null,
    };
  });
}
