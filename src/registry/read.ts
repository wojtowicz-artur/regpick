import path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { RegistryError } from "@/core/errors.js";
import { decodeUtf8 } from "@/core/text.js";
import type { RegistryFile, RegistryItem } from "@/domain/models/registry.js";
import { relativeRegistryPath, shadcnUrl } from "@/domain/registrySource.js";
import type { SourcePlugin } from "@/sdk/extensions.js";
import { parseManifest, readManifest } from "./manifest.js";
import type { RegistryContext } from "./port.js";
import { readSource } from "./source.js";

export type SourceOptions = {
  sources?: readonly SourcePlugin[];
  signal?: AbortSignal;
  offline?: boolean;
};

export function localPath(source: string) {
  return source.startsWith("file://") ? fileURLToPath(source) : relativeRegistryPath(source);
}

export function isLocalSource(source: string) {
  return source.startsWith("file://") || !/^[a-z][\w+.-]*:\/\//i.test(source);
}

function reader(source: string, sources: readonly SourcePlugin[]) {
  const plugin = sources.find((entry) => source.startsWith(entry.scheme + "://"));
  if (plugin) return { type: "source:" + plugin.name, plugin };
  if (isLocalSource(source)) return { type: source.endsWith(".json") ? "file" : "directory" };
  if (source.startsWith("shadcn://")) return { type: "shadcn-v4" };
  if (source.startsWith("http://") || source.startsWith("https://"))
    return {
      type:
        source.includes("ui.shadcn.com") || (source.includes("/r/") && source.endsWith(".json"))
          ? "shadcn-v4"
          : "http",
    };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const attempt = <A>(read: () => A) => Effect.try({ try: read, catch: message });

export function registryReader(
  { fs, http, cwd }: RegistryContext,
  { sources = [], signal, offline = false }: SourceOptions,
) {
  const read = Effect.fnUntraced(function* (source: string) {
    const selected = reader(source, sources);
    if (!selected) return yield* Effect.fail("No registry adapter found for: " + source);
    const { type, plugin } = selected;
    if (plugin) {
      const raw = yield* readSource(plugin, source, http, offline, signal);
      return { raw, type };
    }
    if (type === "http" || type === "shadcn-v4") {
      const url = type === "http" ? source : yield* attempt(() => shadcnUrl(source));
      const data = yield* http.getJson(url);
      return { raw: yield* attempt(() => readManifest(data, url)), type };
    }
    const local = yield* attempt(() => localPath(source));
    const file = type === "directory" ? path.join(local, "registry.json") : local;
    const absolute = path.resolve(cwd, file);
    if (type === "directory" && !fs.existsSync(absolute))
      return yield* Effect.fail("No registry.json found in directory: " + local);
    const bytes = yield* fs.readFile(absolute);
    return { raw: yield* attempt(() => parseManifest(bytes, file)), type };
  });

  const content = Effect.fnUntraced(function* (source: string, type: string, file: RegistryFile) {
    if (type === "http" || type === "shadcn-v4") {
      const ref = file.url || file.path;
      if (!ref) return yield* Effect.fail("File path or URL is missing");
      const url = yield* attempt(() => new URL(ref, source));
      if (!["http:", "https:"].includes(url.protocol))
        return yield* Effect.fail("Remote registries require HTTP(S) file URLs");
      return yield* http.getText(url.href);
    }
    if (type !== "file" && type !== "directory")
      return yield* Effect.fail("Source plugins require inline file content.");
    if (!file.path) return yield* Effect.fail("File path is missing");
    const manifest = yield* attempt(() => localPath(source));
    const bytes = yield* fs.readFile(
      path.resolve(cwd, path.dirname(manifest), relativeRegistryPath(file.path)),
    );
    return yield* attempt(() => decodeUtf8(bytes));
  });

  return {
    load: (source: string) =>
      read(source).pipe(
        Effect.map(({ raw, type }) => ({ raw, meta: { type, originalSource: raw.source } })),
        Effect.mapError(
          (error) =>
            new RegistryError({ message: `Cannot load registry ${source}: ${message(error)}` }),
        ),
      ),
    loadFileContent: Effect.fnUntraced(function* (file: RegistryFile, item: RegistryItem) {
      if (typeof file.content === "string") return file.content;
      const source = item.sourceMeta.originalSource ?? "";
      const selected = reader(source, sources);
      if (!selected)
        return yield* new RegistryError({
          message: `No adapter for file: ${file.path ?? file.url}`,
        });
      return yield* content(source, selected.type, file).pipe(
        Effect.mapError(
          (error) =>
            new RegistryError({
              message: `[${selected.type}] loadFileContent failed: ${message(error)}`,
            }),
        ),
      );
    }),
  };
}
