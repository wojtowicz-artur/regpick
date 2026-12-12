import type { FileChange } from "../changeSet.js";
import type { DependencyIssue } from "../dependencies.js";
import type { DependencyPlan } from "./plan.js";

export type ListResult = {
  command: "list";
  status: "ok";
  source: string;
  components: Array<{ name: string; type: string; version: string | null }>;
};

type ComponentId = { name: string; source: string | null };
type FileStatus = "clean" | "modified" | "missing" | "unknown" | "skipped";
export type ProjectIssue =
  | { code: "pending_operation"; path: string }
  | { code: "missing_source"; component: ComponentId }
  | { code: "missing_registry_dependency"; component: ComponentId; dependency: string }
  | { code: "missing_file" | "unknown_hash"; component: ComponentId; path: string }
  | { code: "missing_package"; spec: string }
  | ({ code: "dependency_conflict" } & DependencyIssue);

export type InspectionResult = {
  command: "status" | "doctor";
  status: "ok" | "issues_found";
  components: Array<
    ComponentId & {
      version: string | null;
      files: Array<{ path: string; status: FileStatus }>;
    }
  >;
  issues: ProjectIssue[];
  warnings: DependencyIssue[];
};

export type PreviewFile = {
  path: string;
  action: FileChange["action"] | "untrack";
  mergeIssue?: FileChange["mergeIssue"];
  diff?: string | null;
};
export type PreviewResult = {
  command: "add" | "update";
  status: "preview" | "up_to_date" | "updates_available";
  reason?: "no_components" | "no_updates" | "no_selection";
  components: Array<{
    name: string;
    source: string;
    currentVersion: string | null;
    availableVersion: string | null;
    files: { created: number; modified: number; conflicts: number; details: PreviewFile[] };
  }>;
  skipped: string[];
  packages: DependencyPlan;
  warnings: DependencyIssue[];
};

export type RegistryIssue =
  | { code: "missing_registry_dependency"; component: string; dependency: string }
  | { code: "dependency_cycle" | "invalid_target"; message: string }
  | { code: "invalid_name"; index: number }
  | { code: "invalid_package"; component: string; spec: string }
  | { code: "unreadable_file"; component: string; file: string; message: string }
  | ({ code: "dependency_conflict" } & DependencyIssue);

export type ValidationResult = {
  command: "validate";
  status: "ok" | "issues_found";
  source: string;
  componentCount: number;
  fileCount: number;
  issues: RegistryIssue[];
};

export type RemovalFile = {
  path: string;
  action:
    | "delete"
    | "missing"
    | "keep_modified"
    | "keep_unknown"
    | "keep_skipped"
    | "keep_external"
    | "keep_unsafe";
};
export type RemovalResult = {
  command: "remove";
  status: "preview";
  components: Array<ComponentId & { version: string | null; files: RemovalFile[] }>;
};

export type CacheResult = {
  command: "cache";
  operation: "list";
  status: "ok";
  entries: Array<{ name: string; bytes: number; modifiedAt: string }>;
};

export type CommandResult =
  | CacheResult
  | ListResult
  | InspectionResult
  | PreviewResult
  | ValidationResult
  | RemovalResult;
