import { configurationLayer } from "@/configuration/runtime.js";
import { shadcnIntegration } from "@/integrations/shadcn/index.js";
import { Effect, Layer } from "effect";
import type { RegistryFlags } from "@/domain/models/intent.js";
import type { InstallationHistory } from "@/execution/history.js";
import { createProjectCache } from "@/execution/cache.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { createFetchHttpLive } from "@/execution/http/fetch.js";
import { HttpPort } from "@/execution/http/port.js";
import { ConfigTag } from "@/configuration/port.js";
import { projectFiles } from "@/execution/fs/project.js";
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
  const settings = configurationLayer(cwd, history);
  return Layer.effect(
    RegistryPort,
    Effect.gen(function* () {
      const http = yield* HttpPort;
      const fs = yield* FileSystemPort;
      const config = yield* ConfigTag;
      const files = projectFiles(cwd, fs);
      return createRegistryService(
        { cwd, http, fs: history ? history.overlay(files) : files },
        {
          signal,
          offline,
          sources: config.plugins.filter((plugin) => plugin.type === "source"),
          historical: !!history,
          integrations: [shadcnIntegration],
          definitions: config.plugins.filter((plugin) => plugin.type === "resource"),
        },
      );
    }),
  ).pipe(Layer.provideMerge(settings), Layer.provide(http));
}
