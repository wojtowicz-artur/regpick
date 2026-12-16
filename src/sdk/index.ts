import type { SourcePlugin, FileTransform, ResourceDefinition } from "./extensions.js";
import type { PackageManagerPlugin } from "./PackageManagerPlugin.js";

export type { PackageManagerPlugin, InstallCommand } from "./PackageManagerPlugin.js";

// The public view stays independent of the schema, defaults and module loader.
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

export type RegpickPlugin =
  | SourcePlugin
  | FileTransform
  | ResourceDefinition
  | PackageManagerPlugin;
