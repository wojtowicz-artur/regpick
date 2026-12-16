import { RegistryError } from "../core/errors.js";
import path from "node:path";
import { itemReference, normalizeItem } from "../domain/registryModel.js";
import { relativeRegistryPath } from "../domain/registrySource.js";
import type { ResourceDefinition } from "../sdk/extensions.js";
import { Effect } from "effect";
import { createResourceResolver } from "./resources.js";
import { registryReader, isLocalSource, localPath, type SourceOptions } from "./read.js";
import {
  RegistryPort,
  type RegistryContext,
  type ManifestRequest,
  type RegistryIntegration,
} from "./port.js";

type RegistryOptions = SourceOptions & {
  historical?: boolean;
  integrations?: readonly RegistryIntegration[];
  definitions?: readonly ResourceDefinition[];
};

export const createRegistryService = (
  context: RegistryContext,
  { historical = false, integrations = [], definitions = [], ...options }: RegistryOptions = {},
): typeof RegistryPort.Service => {
  const resolveResources = createResourceResolver(definitions);
  const { load, loadFileContent } = registryReader(context, options);

  return RegistryPort.of({
    materializeFile(item, input) {
      const integration = integrations.find((entry) => entry.name === item.sourceMeta.type);
      return integration
        ? integration.materialize(input)
        : { content: input.rewrite(input.content), before: input.before };
    },
    loadManifest: Effect.fnUntraced(function* (source: string, request?: ManifestRequest) {
      const integration = integrations.find((entry) => entry.matches(source));
      if (integration) return yield* integration.load(context, source, request);
      const { raw, meta } = request?.candidate
        ? {
            raw: { items: [...request.candidate.items.values()], source },
            meta: { type: "candidate", originalSource: source },
          }
        : yield* load(source);
      const items = yield* Effect.forEach(
        raw.items,
        Effect.fnUntraced(function* (entry: unknown) {
          const target = yield* Effect.try(() => resolveReference(entry, raw.source));
          if (!target) return yield* normalizeItem(entry, meta);
          if (historical && isLocalSource(raw.source) && !isLocalSource(target))
            return yield* new RegistryError({
              message:
                "Historical local registries cannot supply remote references. Select the registry URL directly.",
            });
          const nested = yield* load(target);
          const [component] = nested.raw.items;
          if (
            nested.raw.items.length !== 1 ||
            !component ||
            typeof component !== "object" ||
            !("files" in component) ||
            !Array.isArray(component.files)
          )
            return yield* new RegistryError({
              message: `Expected a single inline component at ${target}`,
            });
          const alias =
            entry && typeof entry === "object" && "name" in entry ? entry.name : undefined;
          return yield* normalizeItem(
            alias ? { ...component, name: alias } : component,
            nested.meta,
          );
        }),
        { concurrency: 8 },
      ).pipe(
        Effect.mapError(
          (error) =>
            new RegistryError({
              message: `Invalid item in ${source}: ${error._tag === "UnknownError" ? String(error.cause) : error.message}`,
            }),
        ),
      );
      const names = new Set<string>();
      let hasResources = false;
      for (const { name, resources } of items) {
        hasResources ||= resources !== undefined;
        if (names.has(name))
          return yield* new RegistryError({ message: `Duplicate registry item: ${name}` });
        names.add(name);
      }
      return {
        items: hasResources ? yield* Effect.forEach(items, resolveResources) : items,
        source: raw.source,
      };
    }),

    loadFileContent,
  });
};

function resolveReference(entry: unknown, source: string) {
  const ref = itemReference(entry);
  if (!ref) return undefined;
  if (!isLocalSource(source)) {
    const url = new URL(ref, source);
    if (!["http:", "https:"].includes(url.protocol))
      throw new Error("Remote registries require HTTP(S) references");
    return url.href;
  }
  if (/^https?:\/\//i.test(ref)) return ref;
  if (!isLocalSource(ref)) throw new Error("Unsupported registry reference");
  return ref.startsWith("file://") || path.isAbsolute(ref)
    ? ref
    : path.join(path.dirname(localPath(source)), relativeRegistryPath(ref));
}
