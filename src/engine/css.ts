import { cssKey, type VariableResource } from "@/domain/resources.js";
import type { CssVariable, RegpickLockfile } from "@/domain/models/state.js";
import type { CssVariableChange } from "@/domain/models/results.js";
import { ValidationError } from "@/core/errors.js";

export type LocalDeclaration = { value: string; raw: string; important: boolean };
export type CssDecision = { change: CssVariableChange; managed: boolean; write?: string | null };

// Every owner constrains the value. Only touched resources require file I/O.
export function cssResources(resources: Iterable<VariableResource>) {
  const groups = new Map<string, VariableResource[]>();
  for (const resource of resources) {
    for (const claims of [resource.previous, resource.next]) {
      const owners = new Set<string>();
      for (const { owner, variable } of claims) {
        if (owners.has(owner))
          throw new ValidationError({
            message: "Duplicate cssVars claim for " + resource.name + " in " + owner + ".",
          });
        owners.add(owner);
        const first = claims[0].variable;
        if (
          variable.value !== first.value ||
          (claims === resource.previous && variable.managed !== first.managed)
        )
          throw new ValidationError({
            message:
              "Conflicting cssVars requirements for " +
              resource.path +
              " " +
              resource.selector +
              " " +
              resource.name +
              " (" +
              claims.map((c) => c.owner).join(", ") +
              "). Review all owners together.",
          });
      }
    }
    if (!resource.affected) continue;
    const group = groups.get(resource.path) ?? [];
    group.push(resource);
    groups.set(resource.path, group);
  }
  return groups;
}

export function decideCss(
  resource: VariableResource,
  local?: LocalDeclaration,
): CssDecision | ValidationError {
  const { path, selector, name, previous, next } = resource;
  const owners = next.map((c) => c.owner).sort();
  const former = new Set(previous.map((c) => c.owner));
  const old = previous[0]?.variable;
  const incoming = next[0]?.variable;
  const managed = old?.managed ?? false;
  const declaration = (v: CssVariable) => name + ": " + v.value + ";";
  const intact = old && managed && local?.raw === declaration(old);
  const added = owners.some((owner) => !former.has(owner));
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
    return result(next.length < previous.length ? "release" : "preserve");
  }
  if (!local?.important && local?.value === incoming.value) {
    // Convergence with a local edit doesn't transfer ownership to the installer.
    return intact ? result("share") : result("keep_existing", false);
  }
  if (intact) return result("replace", true, declaration(incoming));
  return new ValidationError({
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

// Preserve record identity for untouched owners so CSS bookkeeping cannot
// expand a selective update or overwrite the snapshot used for recovery.
export function reconcileCss(proposed: RegpickLockfile, ownership: ReadonlyMap<string, boolean>) {
  if (!ownership.size) return proposed;
  const next = { ...proposed, components: { ...proposed.components } };
  for (const [owner, record] of Object.entries(proposed.components)) {
    const current = record.cssVariables;
    if (!current?.length) continue;
    const cssVariables = current.map((v) => {
      const managed = ownership.get(cssKey(v)) ?? v.managed;
      return managed === v.managed ? v : { ...v, managed };
    });
    if (cssVariables.some((v, i) => v !== current[i]))
      next.components[owner] = { ...record, cssVariables };
  }
  return next;
}
