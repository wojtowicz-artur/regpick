import type { ResourceIndex } from "@/domain/resources.js";
import { ValidationError } from "@/core/errors.js";

// Resolve a logical file only once, even when it contains many shared tokens.
// Package names never participate in the project filesystem namespace.
export function resourcePaths(index: ResourceIndex) {
  const paths = new Set(index.files.keys());
  for (const variable of index.variables.values()) paths.add(variable.path);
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
  for (const variable of index.variables.values()) {
    const resolved = locations.get(variable.path);
    if (!resolved) return unresolved(variable.path);
    if (owners.has(resolved))
      return new ValidationError({
        message: `Cannot manage cssVars in ${variable.path}. The entire file is owned by ${owners.get(resolved)}.`,
      });
  }
}

function unresolved(path: string) {
  return new ValidationError({ message: "Missing physical destination for " + path + "." });
}
