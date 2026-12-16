import { ValidationError } from "@/core/errors.js";
import type { FileCandidate, FileChange } from "@/domain/changeSet.js";
import { packageContext, type PackageSelection } from "@/domain/dependencies.js";
import type { DependencyPlan, Write } from "@/domain/models/plan.js";
import type { DependencyIssue } from "@/domain/models/resultFields.js";
import {
  registryPackages,
  type ComponentPackages,
  type ResourceIndex,
} from "@/domain/resources.js";
import { resourceHandlers } from "./handlers.js";

// Walk the reviewed selection in request order. The index also contains
// unchanged files and detached paths, neither of which implies a write.
export function planFileResources(
  resources: ResourceIndex["files"],
  candidates: readonly FileCandidate[],
) {
  const mutations = new Map<FileChange, Write>();
  const targets = new Set<string>();
  for (const candidate of candidates) {
    const { file } = candidate;
    const resource = resources.get(file.path);
    // Keeping an untracked local file explicitly drops its proposed claim.
    if (!resource && file.action === "preserve") continue;
    if (!resource)
      return new ValidationError({ message: "Missing file resource for " + file.path + "." });
    const decision = resourceHandlers.file(resource, candidate);
    if (decision instanceof ValidationError) return decision;
    if (decision.action === "write") {
      if (targets.has(file.before.resolved))
        return new ValidationError({ message: "Duplicate write for " + file.path + "." });
      targets.add(file.before.resolved);
      mutations.set(file, decision.write);
    }
  }
  return mutations;
}

export function planFileRemoval(
  resources: ResourceIndex["files"],
  path: string,
  owner: string,
  localHash: string | null | undefined,
) {
  const resource = resources.get(path);
  if (!resource) return new ValidationError({ message: "Missing file resource for " + path + "." });
  const decision = resourceHandlers.file(resource, { operation: "remove", owner, localHash });
  if (decision instanceof ValidationError) return decision;
  if (decision.action === "write" || decision.action === "preserve")
    return new ValidationError({ message: "Invalid removal plan for " + path + "." });
  return decision;
}

export function planDependencies(
  components: readonly ComponentPackages[],
  declared: ReadonlyMap<string, string>,
  selection?: PackageSelection,
) {
  return planPackageResources(registryPackages(components), declared, selection);
}

// Check all retained requirements for each selected package. Only newly
// requested packages may trigger an install during an update.
export function planPackageResources(
  resources: ResourceIndex["packages"],
  declared: ReadonlyMap<string, string>,
  selection?: PackageSelection,
) {
  const context = packageContext(declared, selection);
  const packages: DependencyPlan = { dependencies: [], devDependencies: [] };
  const conflicts: DependencyIssue[] = [];
  const unverified: DependencyIssue[] = [];
  for (const resource of resources.values()) {
    const decision = resourceHandlers.package(resource, context);
    if (decision.action === "install") packages[decision.section].push(decision.spec);
    if (decision.action === "issue") {
      const issues = decision.issue.reason === "unverified" ? unverified : conflicts;
      issues.push(decision.issue);
    }
  }
  return { packages, conflicts, unverified };
}
