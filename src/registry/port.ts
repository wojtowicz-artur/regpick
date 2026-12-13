import type { ShadcnImports } from "@/domain/namespaces.js";
import type { RegistryError } from "@/core/errors.js";
import type { Registry, RegistryFile, RegistryItem } from "@/domain/models/registry.js";
import { Context, Effect } from "effect";

export type ManifestRequest = {
  names?: readonly string[];
  retained?: ReadonlySet<string>;
  importsFor?: (name: string) => ShadcnImports | undefined;
  indexOnly?: boolean;
  candidate?: { id: string; registry: string; items: ReadonlyMap<string, unknown> };
};

export class RegistryPort extends Context.Service<
  RegistryPort,
  {
    loadManifest(source: string, request?: ManifestRequest): Effect.Effect<Registry, RegistryError>;
    loadFileContent(file: RegistryFile, item: RegistryItem): Effect.Effect<string, RegistryError>;
  }
>()("RegistryPort") {}
