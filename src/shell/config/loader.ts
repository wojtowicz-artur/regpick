import { appError, ConfigError, type AppError } from "@/core/errors.js";
import { DEFAULT_CONFIG, RegpickConfigSchema, type RegpickConfig } from "@/domain/configModel.js";
import { writeAtomic } from "@/interfaces/fs/files.js";
import { generateConfigCode } from "@/shell/config/generator.js";
import { Effect, Schema as S } from "effect";
import { createJiti } from "jiti";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createConfigLoader, loadConfig } from "unconfig";

// Validate each partial file before merging. unconfig otherwise drops invalid null fields.
const decodeInput = S.decodeUnknownSync(S.encodedSchema(RegpickConfigSchema), {
  onExcessProperty: "error",
});

function validateSource(input: unknown, file: string) {
  try {
    return decodeInput(input);
  } catch (cause) {
    throw new ConfigError({ message: `Invalid config in ${file}: ${String(cause)}` });
  }
}

const configFiles = {
  async parser(file: string) {
    const ext = path.extname(file);
    if (ext === ".json" || ext === ".config" || !ext) {
      return validateSource(JSON.parse(await fs.readFile(file, "utf8")), file);
    }
    // Older init templates import defineConfig even when regpick runs via npx.
    const loader = createJiti(file, {
      alias: { regpick: fileURLToPath(import.meta.resolve("regpick")) },
      fsCache: false,
      moduleCache: false,
      tryNative: false,
    });
    return validateSource(await loader.import(file, { default: true }), file);
  },
  files: ["regpick.config", "regpick", ".regpickrc", "regpickrc"],
  extensions: ["json", "js", "ts", "mjs", "cjs", ""],
};

export type ConfigFormat = "ts" | "mjs" | "cjs" | "js" | "json";

export function detectConfigFormat(cwd: string): Effect.Effect<ConfigFormat, AppError> {
  return Effect.gen(function* () {
    const tsExists = yield* Effect.tryPromise({
      try: () => fs.access(path.join(cwd, "tsconfig.json")),
      catch: () => false,
    }).pipe(
      Effect.map(() => true),
      Effect.catchAll(() => Effect.succeed(false)),
    );

    if (tsExists) return "ts";

    const pkgType = yield* Effect.tryPromise({
      try: () => fs.readFile(path.join(cwd, "package.json"), "utf-8"),
      catch: () => false,
    }).pipe(
      Effect.flatMap((raw) =>
        Effect.try({
          try: (): unknown => JSON.parse(raw),
          catch: () => false,
        }),
      ),
      Effect.map((pkg) => (pkg && typeof pkg === "object" && "type" in pkg ? pkg.type : null)),
      Effect.catchAll(() => Effect.succeed(null)),
    );

    if (pkgType === "module") return "mjs";
    if (pkgType === "commonjs") return "cjs";

    return "mjs";
  });
}

export function resolveTargetConfigPath(cwd: string): Effect.Effect<string, AppError> {
  return Effect.gen(function* () {
    // Reading can inherit a parent config. Initialization must only write in the requested directory.
    const directory = path.resolve(cwd);
    const sources = yield* Effect.tryPromise({
      try: () =>
        createConfigLoader({
          sources: [configFiles],
          cwd: directory,
          stopAt: path.dirname(directory),
        }).findConfigs(),
      catch: (e) => appError("ConfigError", "Failed to resolve config sources", e),
    });

    if (sources.length > 0) {
      return sources[0];
    }

    const format = yield* detectConfigFormat(cwd);
    return path.join(directory, `regpick.config.${format}`);
  });
}

export function readConfig(
  cwd: string,
): Effect.Effect<{ config: RegpickConfig; configPath: string | null }, AppError> {
  return Effect.gen(function* () {
    const { config: loadedConfig, sources } = yield* Effect.tryPromise({
      try: () =>
        loadConfig<unknown>({
          sources: [
            configFiles,
            {
              files: "package.json",
              extensions: [],
              rewrite(config: unknown, file: string) {
                if (typeof config === "object" && config !== null && "regpick" in config) {
                  return validateSource(config.regpick, file);
                }
                return undefined;
              },
            },
          ],
          defaults: DEFAULT_CONFIG,
          merge: true,
          cwd,
        }),
      catch: (e) =>
        e instanceof ConfigError ? e : appError("ConfigError", "Failed to load config", e),
    });

    const validConfig = yield* S.decodeUnknown(RegpickConfigSchema)(loadedConfig).pipe(
      Effect.mapError((e) => appError("ConfigError", `Config validation failed: ${e.message}`)),
    );

    return {
      config: validConfig,
      configPath: sources[0] || null,
    };
  });
}

export function writeDefaultConfig(
  cwd: string,
  { overwrite = false }: { overwrite?: boolean } = {},
): Effect.Effect<{ filePath: string; written: boolean }, AppError> {
  return writeConfig(cwd, DEFAULT_CONFIG, { overwrite });
}

export function writeConfig(
  cwd: string,
  config: RegpickConfig,
  { overwrite = false }: { overwrite?: boolean } = {},
): Effect.Effect<{ filePath: string; written: boolean }, AppError> {
  return Effect.gen(function* () {
    const filePath = yield* resolveTargetConfigPath(cwd);

    const exists = yield* Effect.tryPromise({
      try: () => fs.access(filePath),
      catch: () => false,
    }).pipe(
      Effect.map(() => true),
      Effect.catchAll(() => Effect.succeed(false)),
    );

    if (exists && !overwrite) {
      return { filePath, written: false };
    }

    const ext = path.extname(filePath);
    let format: ConfigFormat = "mjs";
    if (ext === ".ts") format = "ts";
    else if (ext === ".cjs") format = "cjs";
    else if (ext === ".json" || ext === ".config" || !ext) format = "json";

    yield* Effect.tryPromise({
      try: () => {
        const content = generateConfigCode(config, format);
        return overwrite
          ? writeAtomic(filePath, content)
          : fs.writeFile(filePath, content, { flag: "wx" });
      },
      catch: (e) => appError("ConfigError", `Failed to write config to ${filePath}`, e),
    });

    return { filePath, written: true };
  });
}
