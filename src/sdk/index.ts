import type { SourcePlugin, FileTransform, ResourceDefinition } from "./extensions.js";
import type { PackageManagerPlugin } from "./PackageManagerPlugin.js";
import type { RegistryAdapter } from "./RegistryAdapter.js";

export type { RegistryAdapter, RawRegistryData, AdapterContext } from "./RegistryAdapter.js";
export type { PackageManagerPlugin, InstallCommand } from "./PackageManagerPlugin.js";

// The public view stays independent of the schema, defaults and module loader.
// Keep the recursive plugin types together so plugins can inspect their peers.
export interface PluginConfig {
  readonly $schema?: string;
  readonly resolve: {
    readonly targets: Readonly<Record<string, string>>;
    readonly aliases: Readonly<Record<string, string>>;
  };
  readonly registry: {
    readonly sources: Readonly<Record<string, string>>;
    readonly preferManifestTarget: boolean;
  };
  readonly install: {
    readonly packageManager: string;
    readonly overwritePolicy: "prompt" | "overwrite" | "skip";
    readonly allowOutsideProject: boolean;
    readonly cssTargets?: readonly string[];
    readonly jsonTargets?: readonly string[];
  };
  plugins: RegpickPlugin[];
}

export interface TransformContext {
  cwd: string;
  config: PluginConfig;
  meta?: Record<string, unknown>;
}

export interface TransformPlugin {
  readonly type: "transform";
  readonly name: string;
  /** Transforms may use asynchronous computation but must avoid I/O. */
  transform(
    code: string,
    fileId: string,
    ctx: TransformContext,
  ): string | null | Promise<string | null>;
}

export interface PathResolverPlugin {
  readonly type: "path-resolver";
  readonly name: string;
  resolve(
    file: { path?: string; type?: string },
    item: { type: string; name: string },
    defaultPath: string,
    config: PluginConfig,
  ): string | null | undefined;
}

export type RegpickPlugin =
  | SourcePlugin
  | FileTransform
  | ResourceDefinition
  | RegistryAdapter
  | TransformPlugin
  | PackageManagerPlugin
  | PathResolverPlugin;
