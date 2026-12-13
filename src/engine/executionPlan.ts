import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { ChangeSet, ComponentChange, Snapshot } from "@/domain/changeSet.js";
import type { FileBackup } from "@/domain/models/state.js";

type Target = {
  readonly id: string;
  readonly path: string;
  readonly before: Readonly<Snapshot>;
};
type Sheet = Target & { readonly content?: string };
type FileOperation = Target & {
  readonly resource: "file" | "stylesheet";
} & (
    | { readonly kind: "check"; readonly after: string | null }
    | { readonly kind: "write"; readonly content: string; readonly after: string }
  );

export type Deletion = {
  readonly kind: "delete";
  readonly path: string;
  readonly resolved: string;
  readonly before: string;
  readonly mode: number;
};

type InstallPackages = {
  readonly kind: "install";
  readonly manager: string;
  readonly commands: readonly { command: string; args: string[] }[];
};
export type PackageExecution =
  | { readonly kind: "none" | "offline"; readonly commands: readonly [] }
  | InstallPackages;

export type ResourceOperation = FileOperation | Deletion | InstallPackages;
type TargetOperation = Extract<ResourceOperation, { kind: "check" | "write" }>;

// The host keeps these operations private and rebuilds them under the project
// lock. Metadata-only tracking cannot carry writes or package commands.
export type InstallationExecution = {
  readonly kind: "installation";
  readonly targets: readonly TargetOperation[];
  readonly packages: PackageExecution;
};
export type RemovalExecution = {
  readonly kind: "removal";
  readonly targets: readonly TargetOperation[];
  readonly deletions: readonly Deletion[];
};
export type TrackingExecution = {
  readonly kind: "tracking";
  readonly targets: readonly Extract<ResourceOperation, { kind: "check" }>[];
};
export type ExecutionPlan = InstallationExecution | RemovalExecution | TrackingExecution;

function check({ id, path, before }: Target, resource: TargetOperation["resource"]) {
  return { kind: "check", resource, id, path, before: { ...before }, after: before.hash } as const;
}

function target(
  input: Target,
  resource: TargetOperation["resource"],
  content?: string,
): TargetOperation {
  if (content === undefined) return check(input, resource);
  const { id, path, before } = input;
  return {
    kind: "write",
    resource,
    id,
    path,
    before: { ...before },
    content,
    after: computeHash(content),
  };
}

// Multiple variable operations have already been coalesced by the stylesheet
// editor. A no-op remains a check, including a locally edited declaration.
const stylesheet = (sheet: Sheet) => target(sheet, "stylesheet", sheet.content);

export function installationExecution(
  plan: ChangeSet,
  sheets: readonly Sheet[],
  packages: PackageExecution,
): InstallationExecution {
  const targets = plan.changes.flatMap(({ files }) =>
    files.map((file) => target(file, "file", plan.mutations.get(file)?.content)),
  );
  return {
    kind: "installation",
    targets: [...targets, ...sheets.map(stylesheet)],
    packages:
      packages.kind === "install"
        ? {
            ...packages,
            commands: packages.commands.map(({ command, args }) => ({ command, args: [...args] })),
          }
        : packages,
  };
}

export function removalExecution(
  sheets: readonly Sheet[],
  deletions: readonly Deletion[],
): RemovalExecution {
  return {
    kind: "removal",
    targets: sheets.map(stylesheet),
    deletions: deletions.map((op) => ({ ...op })),
  };
}

// The existing removal digest and recovery journal use the same file records.
// Only operations explicitly selected for deletion can produce these records.
export function deletionBackups(plan: RemovalExecution): FileBackup[] {
  return plan.deletions.map(({ path, before, mode }) => ({ path, before, mode, after: null }));
}

export function trackingExecution(
  candidates: readonly ComponentChange[],
  sheets: readonly Sheet[],
): TrackingExecution | ValidationError {
  if (sheets.some((sheet) => sheet.content !== undefined))
    return new ValidationError({
      message: "Tracking requires matching cssVars in the working tree. Review add --diff first.",
    });
  return {
    kind: "tracking",
    targets: [
      ...candidates.flatMap(({ files }) => files.map((file) => check(file, "file"))),
      ...sheets.map((sheet) => check(sheet, "stylesheet")),
    ],
  };
}

// Preserve the approval format. Only hashes and snapshot identity enter the
// digest. In particular, check-only targets keep the original hash.
export function stylesheetInputs(plan: ExecutionPlan) {
  const stylesheets = plan.targets
    .filter((op) => op.resource === "stylesheet")
    .map(({ path, before, after }) => ({ path, before, after }));
  return stylesheets.length ? { stylesheets } : {};
}
