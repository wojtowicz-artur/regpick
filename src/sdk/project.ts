import type {
  PlanOptions,
  TrackingPlanOptions,
  RemovalPlanOptions,
  RegpickClient,
  RegpickFailure,
  RegpickResponse,
  UpdatePlanOptions,
} from "./client.js";

export type UpdateRequest = Omit<
  UpdatePlanOptions,
  "diff" | "typecheck" | "explain" | "candidate"
> & {
  readonly kind: "update";
  readonly saveBase?: boolean;
  readonly candidate?: never;
};
export type AddRequest = Omit<PlanOptions, "diff" | "typecheck"> & {
  readonly kind: "add";
  readonly saveBase?: boolean;
};
export type TrackRequest = Omit<TrackingPlanOptions, "diff" | "bases"> & { readonly kind: "track" };
export type RemoveRequest = RemovalPlanOptions & { readonly kind: "remove" };
type Requests = {
  add: AddRequest;
  update: UpdateRequest;
  track: TrackRequest;
  remove: RemoveRequest;
};
type Kind = keyof Requests;
export type ProjectRequest = Requests[Kind];
type Install = "add" | "update";

export type FileAnswer = {
  readonly id: string;
  readonly choice: "local" | "registry" | "skip-component";
};
export type FileAnswerGroup = {
  readonly ids: readonly string[];
  readonly choice: FileAnswer["choice"];
};
type DocumentReason = "differing_requirements" | "local_value" | "modified" | "missing";
export type DocumentConflict = {
  readonly path: string;
  readonly owners: readonly string[];
} & (
  | {
      readonly kind: "css-variable";
      readonly selector: string;
      readonly name: string;
      readonly reason: DocumentReason | "important";
      readonly position?: { readonly line: number; readonly column: number };
    }
  | { readonly kind: "json-property"; readonly pointer: string; readonly reason: DocumentReason }
);
export type ResourceConflict =
  | DocumentConflict
  | {
      readonly kind: "file";
      readonly id: string;
      readonly component: string;
      readonly path: string;
      readonly reason:
        | "local"
        | "untracked"
        | "deleted"
        | "missing_base"
        | "unsupported"
        | "too_large"
        | "overlap";
    }
  | {
      readonly kind: "package";
      readonly name: string;
      readonly owners: readonly string[];
      readonly reason: "incompatible" | "ambiguous";
    };
/** Initial selection only. An empty review does not authorize an installation. */
export type ConflictReview<K extends Install = Install> = {
  readonly version: 1;
  readonly status: "reviewed";
  readonly total: number;
  readonly counts: Readonly<Record<ResourceConflict["kind"], number>>;
  readonly conflicts: readonly ResourceConflict[];
  readonly unverifiedPackages: readonly string[];
  readonly draft?: ProjectDraft<K>;
};
export type FileQuestion = {
  readonly id: string;
  readonly component: string;
  readonly source: string;
  readonly path: string;
  readonly issue?: string;
  readonly diff?: string | null;
};
type Replay<K extends Kind> = {
  readonly version: 1;
  readonly request: Requests[K] & { readonly kind: K };
  readonly answers: readonly FileAnswer[];
};
export type ProjectDraft<K extends Install = Install> = {
  readonly status: "needs_decision";
  readonly draftId: string;
  readonly replay: Replay<K>;
  readonly questions: readonly FileQuestion[];
};
export type ProjectReference<K extends Kind = Kind> = Replay<K> & { readonly planId: string };
type Preview<K extends Kind> = Exclude<RegpickResponse<K>, RegpickFailure>;
export type PackageExecution =
  | { readonly kind: "none" | "offline"; readonly commands: readonly [] }
  | {
      readonly kind: "install";
      readonly manager: string;
      readonly commands: readonly {
        readonly command: string;
        readonly args: readonly string[];
      }[];
    };
export type ProjectPlan<K extends Kind = Kind> =
  | RegpickFailure
  | ([Extract<K, Install>] extends [never] ? never : ProjectDraft<Extract<K, Install>>)
  | (K extends "track" ? { readonly status: "blocked"; readonly view: Preview<"track"> } : never)
  | { readonly status: "stale" }
  | { readonly status: "unchanged"; readonly view: Preview<K> }
  | {
      readonly status: "ready";
      readonly ref: ProjectReference<K>;
      readonly view: Preview<K>;
      readonly execution: PackageExecution;
    };

export type UpdateDraft = ProjectDraft<"update">;
export type UpdateReference = ProjectReference<"update">;
export type UpdatePlan = ProjectPlan<"update">;
export type AddPlan = ProjectPlan<"add">;
export type TrackPlan = ProjectPlan<"track">;
export type RemovePlan = ProjectPlan<"remove">;
type Display = {
  readonly diff?: boolean;
  /** Include component origins for updates. Never part of the approval. */
  readonly explain?: boolean;
};
export interface Project extends Pick<RegpickClient, "status" | "doctor" | "list" | "validate"> {
  plan<K extends Kind>(
    request: Requests[K] & { readonly kind: K },
    display?: Display,
  ): Promise<ProjectPlan<K>>;
  reviewConflicts<K extends Install>(
    request: Requests[K] & { readonly kind: K },
  ): Promise<ConflictReview<K> | RegpickFailure>;
  resolve<K extends Install>(
    draft: ProjectDraft<K>,
    answers: readonly (FileAnswer | FileAnswerGroup)[],
    display?: Display,
  ): Promise<ProjectPlan<K>>;
  previewCandidate(
    input: UpdatePlanOptions & { readonly candidate: string; readonly registry: string },
  ): Promise<RegpickResponse<"update">>;
}

export type WriteConsent = { readonly project: true; readonly packages: "allow" | "deny" };
export type ProjectReceipt =
  | RegpickFailure
  | { readonly status: "stale" | "recovery_required" }
  | {
      readonly status: "packages_failed";
      readonly planId: string;
      readonly error: RegpickFailure["error"];
    }
  | {
      readonly status: "applied";
      readonly planId: string;
      readonly packages: "installed" | "deferred" | "none";
    };
export type UpdateReceipt = ProjectReceipt;
export interface Writer {
  apply(ref: ProjectReference, consent: WriteConsent): Promise<ProjectReceipt>;
}
