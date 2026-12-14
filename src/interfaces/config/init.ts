import { Effect, Layer } from "effect";
import path from "node:path";
import { ConfigError } from "@/core/errors.js";
import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { generateConfigCode, type ConfigFormat } from "./generator.js";
import { InitConfigPort } from "./port.js";
import { configSources } from "./sources.js";

type FileSystem = typeof FileSystemPort.Service;

function defaultFormat(fs: FileSystem, cwd: string) {
  return Effect.gen(function* () {
    if (yield* fs.pathExists(path.join(cwd, "tsconfig.json"))) return "ts";
    const pkg = yield* fs
      .readJsonSync(path.join(cwd, "package.json"))
      .pipe(Effect.catch(() => Effect.succeed(null)));
    return pkg && typeof pkg === "object" && "type" in pkg && pkg.type === "commonjs"
      ? "cjs"
      : "mjs";
  });
}

function formatOf(filePath: string): ConfigFormat {
  const ext = path.extname(filePath);
  if (ext === ".cjs") return "cjs";
  if (ext === ".ts") return "ts";
  if (ext === ".json" || ext === ".config" || !ext) return "json";
  return "mjs";
}

export function localConfigFiles(directory: string, multiple = true) {
  return Effect.tryPromise({
    try: async () => {
      const { createConfigLoader } = await import("unconfig");
      return createConfigLoader({
        sources: [configSources],
        merge: multiple,
        cwd: directory,
        stopAt: path.dirname(directory),
      }).findConfigs();
    },
    catch: (cause) => new ConfigError({ message: "Failed to resolve config sources", cause }),
  });
}

function createInitConfig(fs: FileSystem) {
  return InitConfigPort.of({
    prepare: (cwd) =>
      Effect.gen(function* () {
        // Only discover the local file. Init must work even when loading it would fail.
        const directory = path.resolve(cwd);
        const [existing] = yield* localConfigFiles(directory, false);
        const filePath =
          existing ?? path.join(directory, `regpick.config.${yield* defaultFormat(fs, directory)}`);
        const exists = Boolean(existing);
        const content = generateConfigCode(DEFAULT_CONFIG, formatOf(filePath));
        // Bind the write to this target before prompting. A new file must never be replaced.
        const write = fs
          .writeFile(filePath, content, { exclusive: !exists })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ConfigError({ message: `Failed to write config to ${filePath}`, cause }),
            ),
          );
        return { filePath, exists, write };
      }),
  });
}

export const InitConfigLive = Layer.effect(
  InitConfigPort,
  Effect.map(FileSystemPort, createInitConfig),
);
