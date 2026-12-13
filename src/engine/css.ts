import type { CssVariable, RegpickLockfile } from "@/domain/models/state.js";
import type { CssVariableChange } from "@/domain/models/results.js";
import { ValidationError } from "@/core/errors.js";

type Claims = Map<string, CssVariable>;
type Resource = Pick<CssVariable, "path" | "selector" | "name"> & {
  previous: Claims;
  next: Claims;
  affected: boolean;
};
export type LocalDeclaration = { value: string; raw: string; important: boolean };
export type CssDecision = { change: CssVariableChange; managed: boolean; write?: string | null };

const fail = (message: string) => {
  throw new ValidationError({ message });
};
export const cssKey = (v: Pick<CssVariable, "path" | "selector" | "name">) =>
  JSON.stringify([v.path, v.selector, v.name]);

// A selection changes the owner set, but excluded consumers still constrain it.
// Group by logical identity before asking the host to open any stylesheet.
export function cssResources(previous: RegpickLockfile, next: RegpickLockfile) {
  const resources = new Map<string, Resource>();
  function collect(state: RegpickLockfile, side: "previous" | "next") {
    for (const [owner, record] of Object.entries(state.components)) {
      for (const variable of record.cssVariables ?? []) {
        const { path, selector, name } = variable;
        const key = cssKey(variable);
        const resource = resources.get(key) ?? {
          path,
          selector,
          name,
          previous: new Map(),
          next: new Map(),
          affected: false,
        };
        if (resource[side].has(owner))
          fail("Duplicate cssVars claim for " + name + " in " + owner + ".");
        resource[side].set(owner, variable);
        if (previous === next || previous.components[owner] !== next.components[owner])
          resource.affected = true;
        resources.set(key, resource);
      }
    }
  }
  collect(previous, "previous");
  collect(next, "next");
  const groups = new Map<string, Resource[]>();
  for (const resource of resources.values()) {
    for (const claims of [resource.previous, resource.next]) {
      const values = [...claims.values()];
      if (
        values.some(
          (v) =>
            v.value !== values[0].value ||
            (claims === resource.previous && v.managed !== values[0].managed),
        )
      )
        fail(
          "Conflicting cssVars requirements for " +
            resource.path +
            " " +
            resource.selector +
            " " +
            resource.name +
            " (" +
            [...claims.keys()].join(", ") +
            "). Review all owners together.",
        );
    }
    if (!resource.affected) continue;
    const group = groups.get(resource.path) ?? [];
    group.push(resource);
    groups.set(resource.path, group);
  }
  return groups;
}

export function decideCss(resource: Resource, local?: LocalDeclaration): CssDecision {
  const { path, selector, name, previous, next } = resource;
  const owners = [...next.keys()].sort();
  const old = previous.values().next().value;
  const incoming = next.values().next().value;
  const managed = old?.managed ?? false;
  const declaration = (v: CssVariable) => name + ": " + v.value + ";";
  const intact = old && managed && local?.raw === declaration(old);
  const added = owners.some((owner) => !previous.has(owner));
  const result = (
    action: CssVariableChange["action"],
    owned = managed,
    write?: string | null,
  ): CssDecision => {
    const diff =
      write === undefined
        ? undefined
        : [...(local ? ["- " + local.raw] : []), ...(write ? ["+ " + write] : [])].join("\n");
    return {
      change: { path, selector, name, action, owners, ...(diff && { diff }) },
      managed: owned,
      write,
    };
  };

  if (!incoming) {
    if (intact) return result("delete", false, null);
    return result(managed ? "keep_modified" : "keep_existing", false);
  }
  if (!old && !local) return result("create", true, declaration(incoming));
  if (old && old.value === incoming.value && !added) {
    if (!local || local.important || local.value !== old.value || (managed && !intact))
      return result("keep_modified");
    return result(next.size < previous.size ? "release" : "preserve");
  }
  if (!local?.important && local?.value === incoming.value) {
    // Convergence with a local edit doesn't transfer ownership to the installer.
    return intact ? result("share") : result("keep_existing", false);
  }
  if (intact) return result("replace", true, declaration(incoming));
  throw new ValidationError({
    message:
      "Local CSS conflicts with cssVars at " +
      path +
      " " +
      selector +
      " " +
      name +
      ". Review the declaration before retrying. --overwrite does not replace local CSS.",
  });
}
