import { Effect, Layer } from "effect";
import path from "node:path";
import { ConfigError } from "@/core/errors.js";
import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { generateConfigCode, type ConfigFormat } from "./generator.js";
import { InitConfigPort } from "./port.js";
import { computeHash } from "@/core/hash.js";
import { localConfigFile } from "./sources.js";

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
  if (ext === ".json") return "json";
  return "mjs";
}

function createInitConfig(fs: FileSystem) {
  return InitConfigPort.of({
    prepare: (cwd) =>
      Effect.gen(function* () {
        // Only discover the local file. Init must work even when loading it would fail.
        const directory = path.resolve(cwd);
        const existing = yield* localConfigFile(directory);
        const filePath =
          existing ?? path.join(directory, `regpick.config.${yield* defaultFormat(fs, directory)}`);
        const exists = Boolean(existing);
        const content = generateConfigCode(DEFAULT_CONFIG, formatOf(filePath));
        const root = (yield* fs.inspectPath(directory)).resolved;
        const target = path.join(root, path.basename(filePath));
        if ((yield* fs.inspectPath(target)).resolved !== target)
          return yield* new ConfigError({
            message: "Use a regular local config without symlinks.",
          });
        const expectedHash = existing ? computeHash(yield* fs.readFile(target)) : null;
        const write = Effect.gen(function* () {
          if (
            (yield* fs.inspectPath(directory)).resolved !== root ||
            (yield* localConfigFile(directory)) !== existing
          )
            return yield* new ConfigError({
              message: "Config files changed during review. Retry the command.",
            });
          yield* fs.writeFile(target, content, { expectedHash }).pipe(
            Effect.mapError(
              (cause) =>
                new ConfigError({
                  message: `Failed to write config to ${filePath}. Check for changes and retry.`,
                  cause,
                }),
            ),
          );
        });
        return { filePath, exists, write };
      }),
  });
}

export const InitConfigLive = Layer.effect(
  InitConfigPort,
  Effect.map(FileSystemPort, createInitConfig),
);
