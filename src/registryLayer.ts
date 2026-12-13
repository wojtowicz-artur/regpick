import { shadcnIntegration } from "@/integrations/shadcn/index.js";
import { Effect, Layer, Schema as S } from "effect";
import { ConfigError } from "@/core/errors.js";
import type { RegistryFlags } from "@/domain/models/intent.js";
import type { InstallationHistory } from "@/execution/history.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import { JsonConfigSchema } from "@/domain/configModel.js";
import { createProjectCache } from "@/execution/cache.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { createFetchHttpLive } from "@/execution/http/fetch.js";
import { HttpPort } from "@/execution/http/port.js";
import { readConfig } from "@/interfaces/config/loader.js";
import { loadPlugins } from "@/interfaces/config/plugins.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import {
  ShadcnRegistryAdapter,
  HttpRegistryAdapter,
  FileRegistryAdapter,
  DirectoryRegistryAdapter,
  createAdapterContext,
} from "@/registry/adapters/index.js";
import { sourceAdapter } from "@/registry/adapters/source.js";
import { RegistryPort } from "@/registry/port.js";
import { createRegistryService } from "@/registry/service.js";

export function registryLayer(
  { cwd, cache, offline }: RegistryFlags,
  signal?: AbortSignal,
  history?: InstallationHistory,
) {
  const http = createFetchHttpLive(
    cache || offline ? { signal, cache: createProjectCache(cwd), offline } : { signal },
  );
  const settings = Layer.effect(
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
  return Layer.effect(
    RegistryPort,
    Effect.gen(function* () {
      const http = yield* HttpPort;
      const fs = yield* FileSystemPort;
      const config = yield* ConfigTag;
      const context = createAdapterContext(http, fs, cwd);
      if (history) context.fs = history.overlay(context.fs);
      return createRegistryService(
        [
          ...config.plugins
            .filter((plugin) => plugin.type === "source")
            .map((plugin) =>
              sourceAdapter(plugin, !!offline, signal ?? new AbortController().signal),
            ),
          ...config.plugins.filter((plugin) => plugin.type === "registry-adapter"),
          new ShadcnRegistryAdapter(),
          new HttpRegistryAdapter(),
          new FileRegistryAdapter(),
          new DirectoryRegistryAdapter(),
        ],
        context,
        {
          historical: !!history,
          integrations: [shadcnIntegration],
          definitions: config.plugins.filter((plugin) => plugin.type === "resource"),
        },
      );
    }),
  ).pipe(Layer.provideMerge(settings), Layer.provide(http));
}
