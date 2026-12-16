import { componentsSource } from "@/domain/namespaces.js";
import type { ProjectState } from "@/domain/models/state.js";
import type { ResourceIndex } from "@/domain/resources.js";
import { ValidationError } from "@/core/errors.js";

// Resolve a logical file only once, even when it contains many shared tokens.
// Package names never participate in the project filesystem namespace.
export function resourcePaths(index: ResourceIndex) {
  const paths = new Set(index.files.keys());
  for (const variable of index.variables.values()) paths.add(variable.path);
  for (const property of index.properties.values()) paths.add(property.path);
  return paths;
}

// The same owner may keep its file between snapshots. A second owner, a
// transfer in the same operation or a declaration inside that file is unsafe.
export function ownershipConflict(index: ResourceIndex, locations: ReadonlyMap<string, string>) {
  const owners = new Map<string, string>();
  // The execution plan groups edits by logical path. Two aliases would
  // otherwise produce separate snapshots and writes to the same document.
  const paths = new Map<string, string>();
  function checkPath(resolved: string, path: string) {
    const other = paths.get(resolved);
    if (other !== undefined && other !== path)
      return new ValidationError({
        message: `Multiple resource paths target the same file: ${other} and ${path}.`,
      });
    paths.set(resolved, path);
  }
  for (const file of index.files.values()) {
    const resolved = locations.get(file.path);
    if (!resolved) return unresolved(file.path);
    for (const claims of [file.previous, file.next]) {
      for (const { owner: key } of claims) {
        const owner = owners.get(resolved);
        if (owner !== undefined && owner !== key)
          return new ValidationError({
            message: `Multiple registry files target the same path: ${file.path} is already owned by ${owner} (requested by ${key}).`,
          });
        owners.set(resolved, key);
      }
      if (claims.length > 1)
        return new ValidationError({
          message: "Multiple registry files target the same path: " + file.path,
        });
    }
    const collision = checkPath(resolved, file.path);
    if (collision) return collision;
  }
  for (const members of [index.variables, index.properties]) {
    for (const member of members.values()) {
      const resolved = locations.get(member.path);
      if (!resolved) return unresolved(member.path);
      if (owners.has(resolved)) {
        const label = member.kind === "css-variable" ? "cssVars" : "jsonProperties";
        return new ValidationError({
          message: `Cannot manage ${label} in ${member.path}. The entire file is owned by ${owners.get(resolved)}.`,
        });
      }
      const collision = checkPath(resolved, member.path);
      if (collision) return collision;
    }
  }
}

function unresolved(path: string) {
  return new ValidationError({ message: "Missing physical destination for " + path + "." });
}

export type ResourceAccess =
  | "inspect"
  | "remove"
  | { jsonTargets?: readonly string[]; cssTargets?: readonly string[] };

export function checkResourceAccess(
  resources: ResourceIndex,
  previous: ProjectState,
  proposed: ProjectState,
  access: ResourceAccess,
) {
  // Inspection and explicit removal rely solely on previously recorded
  // claims. Attaching or updating a registry requires consumer consent.
  if (typeof access === "object") {
    // shadcn already binds its stylesheet through components.json. Check
    // both sides so a native definition cannot silently move or release it.
    const stylesheets = new Set(access.cssTargets);
    for (const variable of resources.variables.values()) {
      if (!variable.affected || stylesheets.has(variable.path)) continue;
      if (
        variable.previous.some(
          ({ owner }) => previous.components[owner].source !== componentsSource,
        ) ||
        variable.next.some(({ owner }) => proposed.components[owner].source !== componentsSource)
      )
        return new ValidationError({
          message: `Review ${variable.path} before adding it to install.cssTargets in the project configuration.`,
        });
    }
    const allowed = new Set(access.jsonTargets);
    for (const property of resources.properties.values()) {
      if (property.affected && !allowed.has(property.path))
        return new ValidationError({
          message: `Review ${property.path} before adding it to install.jsonTargets in the project configuration.`,
        });
    }
  }
}
