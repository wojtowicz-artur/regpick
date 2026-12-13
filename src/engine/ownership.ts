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
    }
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
    }
  }
}

function unresolved(path: string) {
  return new ValidationError({ message: "Missing physical destination for " + path + "." });
}
