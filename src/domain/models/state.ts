import type { JsonProperty } from "../jsonProperties.js";
import type { cssSelector } from "../cssVariables.js";
import type { ShadcnImports, ShadcnTransform } from "../namespaces.js";

export const LOCKFILE_NAME = "regpick.lock.json";
export const JOURNAL_NAME = ".regpick-journal.json";

export const PROJECT_LOCK = ".regpick-lock";
export const BASE_DIRECTORY = ".regpick/bases";

export function isStatePath(relative: string) {
  const [first, second] = relative.split(/[\\/]/);
  if (first.toLowerCase() === ".regpick" && (!second || second.toLowerCase() === "bases"))
    return true;
  return [JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK].includes(first.toLowerCase());
}

export type CssVariable = {
  readonly path: string;
  readonly selector: typeof cssSelector.Type;
  readonly name: string;
  readonly value: string;
  readonly managed: boolean;
};
export type OwnedJsonProperty = JsonProperty & { readonly managed: boolean };

// Unknown fields belong to the owner that supplied them. Carry them through
// updates. Missing dependency evidence is different from a verified empty list.
export type InstalledComponent = {
  readonly [key: string]: unknown;
  readonly name?: string;
  readonly source?: string;
  readonly version?: string;
  readonly installedAt: string;
  readonly portableBases?: boolean;
  readonly shadcnImports?: ShadcnImports;
  readonly skippedPaths?: string[];
  readonly dependencies?: string[];
  readonly devDependencies?: string[];
  readonly registryDependencies?: string[];
  readonly jsonProperties?: readonly OwnedJsonProperty[];
  readonly cssVariables?: readonly CssVariable[];
  readonly files: {
    readonly [key: string]: unknown;
    readonly path: string;
    readonly hash?: string;
    readonly shadcnTransform?: ShadcnTransform;
  }[];
};

export type ProjectState = {
  readonly components: Record<string, InstalledComponent>;
  readonly [key: string]: unknown;
};

export type FileBackup = {
  readonly path: string;
  readonly before: string;
  readonly after: string | null;
  readonly mode?: number;
};
