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
};

export type OverwritePolicy = "prompt" | "overwrite" | "skip";

export type Write = { id: string; content: string };
export type CheckedWrite = Write & { expectedHash: string | null };
