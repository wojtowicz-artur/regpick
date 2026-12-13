import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { ChangeSet, ComponentChange, Snapshot } from "@/domain/changeSet.js";
import type { FileBackup } from "@/domain/models/state.js";

type Target = {
  readonly id: string;
  readonly path: string;
  readonly before: Readonly<Snapshot>;
};
export type DocumentTarget = Target & {
  readonly resource: "stylesheet" | "json";
  readonly content?: string;
};
type FileOperation = Target & {
  readonly resource: "file" | DocumentTarget["resource"];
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
  readonly commands: readonly { readonly command: string; readonly args: readonly string[] }[];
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

// The editor coalesces all member edits into one checked document.
const documentTarget = (doc: DocumentTarget) => target(doc, doc.resource, doc.content);

export function installationExecution(
  plan: ChangeSet,
  documents: readonly DocumentTarget[],
  packages: PackageExecution,
): InstallationExecution {
  const targets = plan.changes.flatMap(({ files }) =>
    files.map((file) => target(file, "file", plan.mutations.get(file)?.content)),
  );
  return {
    kind: "installation",
    targets: [...targets, ...documents.map(documentTarget)],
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
  documents: readonly DocumentTarget[],
  deletions: readonly Deletion[],
): RemovalExecution {
  return {
    kind: "removal",
    targets: documents.map(documentTarget),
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
  documents: readonly DocumentTarget[],
): TrackingExecution | ValidationError {
  const edit = documents.find((doc) => doc.content !== undefined);
  if (edit)
    return new ValidationError({
      message: `Tracking requires matching ${edit.resource === "json" ? "jsonProperties" : "cssVars"} in the working tree. Review add --diff first.`,
    });
  return {
    kind: "tracking",
    targets: [
      ...candidates.flatMap(({ files }) => files.map((file) => check(file, "file"))),
      ...documents.map((doc) => check(doc, doc.resource)),
    ],
  };
}

// Preserve the approval format. Only hashes and snapshot identity enter the
// digest. In particular, check-only targets keep the original hash.
export function documentInputs(plan: ExecutionPlan) {
  const inputs = (resource: DocumentTarget["resource"]) =>
    plan.targets
      .filter((op) => op.resource === resource)
      .map(({ path, before, after }) => ({ path, before, after }));
  const stylesheets = inputs("stylesheet");
  const jsonDocuments = inputs("json");
  return {
    ...(stylesheets.length && { stylesheets }),
    ...(jsonDocuments.length && { jsonDocuments }),
  };
}
