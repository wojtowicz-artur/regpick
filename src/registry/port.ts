import type { Snapshot, PreparedFile } from "@/domain/changeSet.js";
import type { InstalledComponent } from "@/domain/models/state.js";
import type { AdapterContext } from "@/sdk/RegistryAdapter.js";
import type { RegistryError } from "@/core/errors.js";
import type { Registry, RegistryFile, RegistryItem } from "@/domain/models/registry.js";
import { Context, Effect } from "effect";

export type ManifestRequest = {
  names?: readonly string[];
  retained?: ReadonlySet<string>;
  previous?: (name: string) => InstalledComponent | undefined;
  indexOnly?: boolean;
  candidate?: { id: string; registry: string; items: ReadonlyMap<string, unknown> };
};

export type FileInput = {
  sourceFile: RegistryFile;
  content: string;
  previous?: InstalledComponent["files"][number];
  before: Snapshot;
  allowVariants: boolean;
  rewrite(content: string): string;
};

type PreparedContent = Omit<PreparedFile, "id" | "path" | "hash">;

export class RegistryPort extends Context.Service<
  RegistryPort,
  {
    materializeFile(item: RegistryItem, input: FileInput): PreparedContent;
    loadManifest(source: string, request?: ManifestRequest): Effect.Effect<Registry, RegistryError>;
    loadFileContent(file: RegistryFile, item: RegistryItem): Effect.Effect<string, RegistryError>;
  }
>()("RegistryPort") {}

/** A built-in registry format may resolve an entire graph on demand. */
export interface RegistryIntegration {
  readonly name: string;
  materialize(input: FileInput): PreparedContent;
  matches(source: string): boolean;
  load(context: AdapterContext, source: string, request?: ManifestRequest): Promise<Registry>;
}
