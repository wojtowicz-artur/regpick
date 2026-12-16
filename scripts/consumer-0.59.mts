// Bind both releases to the same type parameter before comparing generic aliases.
import type * as Old from "baseline";
import * as Next from "candidate";

type Compatible<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Check<T extends true> = T;
type Command = Extract<Old.RegpickResult, { command: string }>["command"];
type Kind = Old.ProjectRequest["kind"];
type Install = Extract<Kind, "add" | "update">;

type Responses = Check<
  { [K in Command]: Compatible<Old.RegpickResponse<K>, Next.RegpickResponse<K>> }[Command]
>;
type Plans = Check<{ [K in Kind]: Compatible<Old.ProjectPlan<K>, Next.ProjectPlan<K>> }[Kind]>;
type References = Check<
  { [K in Kind]: Compatible<Old.ProjectReference<K>, Next.ProjectReference<K>> }[Kind]
>;
type Drafts = Check<
  { [K in Install]: Compatible<Old.ProjectDraft<K>, Next.ProjectDraft<K>> }[Install]
>;
type Reviews = Check<
  { [K in Install]: Compatible<Old.ConflictReview<K>, Next.ConflictReview<K>> }[Install]
>;
type Defaults = Check<
  Compatible<
    [Old.ProjectPlan, Old.ProjectReference, Old.ProjectDraft, Old.ConflictReview],
    [Next.ProjectPlan, Next.ProjectReference, Next.ProjectDraft, Next.ConflictReview]
  >
>;

// TypeScript cannot compare two independent copies of Project.plan directly,
// even for the same release. Compare each supported instantiation instead.
declare const previous: Old.Project;
declare const current: Next.Project;
type Generic = "plan" | "reviewConflicts" | "resolve";
type Project = Check<Compatible<Omit<Old.Project, Generic>, Omit<Next.Project, Generic>>>;
type Factory = Check<
  Compatible<Parameters<typeof Old.openProject>, Parameters<typeof Next.openProject>>
>;
const create: (...args: Parameters<typeof Old.openProject>) => Next.Project = Next.openProject;
type PlanMethods = Check<
  { [K in Kind]: Compatible<typeof previous.plan<K>, typeof current.plan<K>> }[Kind]
>;
type ResolveMethods = Check<
  { [K in Install]: Compatible<typeof previous.resolve<K>, typeof current.resolve<K>> }[Install]
>;
type ConflictMethods = Check<
  {
    [K in Install]: Compatible<
      typeof previous.reviewConflicts<K>,
      typeof current.reviewConflicts<K>
    >;
  }[Install]
>;

// Compare each retained plugin verbatim. Custom managers lose the unused
// lockfiles list and gain the same identity fields as the other v1 plugins.
type Manager = Omit<Extract<Old.RegpickPlugin, { type: "package-manager" }>, "lockfiles"> & {
  readonly apiVersion: 1;
  readonly version: string;
};
type Plugin = Extract<Old.RegpickPlugin, { apiVersion: number }> | Manager;
type ManagerContract = Check<Compatible<Manager, Next.PackageManagerPlugin>>;
type Extensions = Check<Compatible<Plugin, Next.RegpickPlugin>>;
type Settings = Check<
  Compatible<Omit<Old.PluginConfig, "plugins"> & { plugins: Plugin[] }, Next.PluginConfig>
>;
type Config = Omit<Old.RegpickConfig, "plugins"> & { readonly plugins: (string | Plugin)[] };
type Input = Omit<Old.RegpickConfigInput, "plugins"> & { readonly plugins?: (string | Plugin)[] };
type ConfigContract = Check<Compatible<Config, Next.RegpickConfig>>;
type InputContract = Check<Compatible<Input, Next.RegpickConfigInput>>;
type Define = Check<Compatible<<T extends Input>(config: T) => T, typeof Next.defineConfig>>;
