import type { RegpickResult } from "./results.generated.js";

type Success = Extract<RegpickResult, { command: string }>;
type ByCommand = { [R in Success as R["command"]]: R };
export type RegpickFailure = Extract<RegpickResult, { status: "error" }>;
export type RegpickResponse<C extends keyof ByCommand> =
  | (ByCommand[C] & { readonly command: C })
  | RegpickFailure;

export interface RegpickOptions {
  /** Project directory, resolved when creating the client. */
  readonly cwd?: string;
  /** Read local registries or existing cached responses without HTTP. */
  readonly offline?: boolean;
  /** Cancel pending and future requests on this client. */
  readonly signal?: AbortSignal;
}

type TypecheckOptions = {
  /** Preview only. Use true for tsconfig.json or supply a project-relative config path. Loads the project's trusted TypeScript. */
  readonly typecheck?: boolean | string;
};
export type PlanOptions = TypecheckOptions & {
  readonly registry: string;
  readonly components: readonly string[];
  readonly diff?: boolean;
  readonly portable?: boolean;
  readonly overwrite?: boolean;
};

export type TrackingPlanOptions = {
  /** Include per-file verification of bases for already tracked components. */
  readonly bases?: boolean;
  readonly registry: string;
  readonly components: readonly string[];
  readonly from?: string;
  readonly diff?: boolean;
  readonly portable?: boolean;
};

export type UpdatePlanOptions = TypecheckOptions & {
  /** Include local component origins and plugin metadata in the preview. */
  readonly explain?: boolean;
  /** Local inline JSON artifact for the selected registry. Preview only. */
  readonly candidate?: string;
  readonly registry?: string;
  readonly components?: readonly string[];
  readonly exclude?: readonly string[];
  readonly diff?: boolean;
  readonly portable?: boolean;
  readonly merge?: boolean;
  readonly overwrite?: boolean;
};

export type RemovalPlanOptions = {
  readonly components: readonly string[];
  readonly registry?: string;
};

export type ValidationOptions = {
  readonly format?: "shadcn";
  readonly registry?: string;
  readonly components?: readonly string[];
};
export type DoctorOptions = { readonly bases?: boolean };

/** Read-only operations. Check result.status before accessing command-specific fields. */
export interface RegpickClient {
  list(registry?: string): Promise<RegpickResponse<"list">>;
  validate(registry: string, options?: ValidationOptions): Promise<RegpickResponse<"validate">>;
  status(): Promise<RegpickResponse<"status">>;
  /** Inspect local merge bases and their availability at Git HEAD on request. */
  doctor(options?: DoctorOptions): Promise<RegpickResponse<"doctor">>;
  plan(options: PlanOptions): Promise<RegpickResponse<"add">>;
  planTracking(options: TrackingPlanOptions): Promise<RegpickResponse<"track">>;
  planUpdate(options?: UpdatePlanOptions): Promise<RegpickResponse<"update">>;
  planRemoval(options: RemovalPlanOptions): Promise<RegpickResponse<"remove">>;
}
