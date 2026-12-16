import path from "node:path";
import { Effect } from "effect";
import { ConfigError } from "@/core/errors.js";

const extensions = ["json", "js", "ts", "mjs", "cjs"];
const names = ["regpick.config", "regpick"];
const supported = new Set(names.flatMap((name) => extensions.map((ext) => name + "." + ext)));

// Discover retired names so that a project cannot silently lose its settings.
export const configSources = {
  files: [...names, ".regpickrc", "regpickrc"],
  extensions: [...extensions, ""],
};

export function checkConfigFiles(files: string[]) {
  const directories = new Map<string, string>();
  for (const file of files) {
    const name = path.basename(file);
    if (name === "package.json") continue;
    if (!supported.has(name)) {
      const ext = path.extname(name).slice(1);
      const target = "regpick.config." + (extensions.includes(ext) ? ext : "json");
      throw new ConfigError({
        message: `Unsupported config ${file}. Move settings to ${target} in the same directory. Merge with any existing config first.`,
      });
    }
    const directory = path.dirname(file);
    const previous = directories.get(directory);
    if (previous)
      throw new ConfigError({
        message: `Multiple local Regpick configs in ${directory}. Combine ${previous} and ${name} into one file.`,
      });
    directories.set(directory, name);
  }
}

export function localConfigFile(directory: string) {
  return Effect.tryPromise({
    try: async () => {
      const { createConfigLoader } = await import("unconfig");
      const files = await createConfigLoader({
        sources: [configSources],
        merge: true,
        cwd: directory,
        stopAt: path.dirname(directory),
      }).findConfigs();
      checkConfigFiles(files);
      return files[0];
    },
    catch: (cause) =>
      cause instanceof ConfigError
        ? cause
        : new ConfigError({ message: "Failed to resolve config sources", cause }),
  });
}
