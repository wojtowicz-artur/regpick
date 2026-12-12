import type { RegistryFile, RegistryItem } from "./registry.js";

export type PlannedWrite = {
  item: RegistryItem;
  sourceFile: RegistryFile;
  absoluteTarget: string;
  relativeTarget: string;
};

export type DependencyPlan = {
  dependencies: string[];
  devDependencies: string[];
};

export type InstallPlan = {
  selectedItems: RegistryItem[];
  plannedWrites: PlannedWrite[];
  dependencyPlan: DependencyPlan;
};

export type ResolvedPlan = InstallPlan & {
  skipped: PlannedWrite[];
  installCommands: InstallCommand[];
};

export type OverwritePolicy = "prompt" | "overwrite" | "skip";

export interface InstallCommand {
  command: string;
  args: string[];
}
