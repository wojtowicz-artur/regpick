import type { RegpickLockfile } from "@/domain/models/state.js";
import {
  cssKey,
  propertyKey,
  type PropertyResource,
  type VariableResource,
} from "@/domain/resources.js";
import type { MemberAction } from "@/domain/models/results.js";
import { ValidationError } from "@/core/errors.js";

type Member = VariableResource | PropertyResource;
type Claim = Member["previous"][number];
const requirement = (claim: Claim) => ("variable" in claim ? claim.variable : claim.property);

// Validate both complete sets before reading a document. A newly proposed
// owner starts unmanaged, then inherits the decision for the shared member.
export function groupMembers<R extends Member>(resources: Iterable<R>) {
  const groups = new Map<string, R[]>();
  const pointers = new Map<string, Set<string>>();
  for (const resource of resources) {
    const { path } = resource;
    const label = resource.kind === "css-variable" ? "cssVars" : "jsonProperties";
    const key =
      resource.kind === "css-variable" ? resource.selector + " " + resource.name : resource.pointer;
    for (const claims of [resource.previous, resource.next]) {
      const owners = new Set<string>();
      for (const claim of claims) {
        if (owners.has(claim.owner))
          throw new ValidationError({
            message: `Duplicate ${label} claim for ${key} in ${claim.owner}.`,
          });
        owners.add(claim.owner);
        const first = requirement(claims[0]);
        const member = requirement(claim);
        if (
          member.value !== first.value ||
          (claims === resource.previous && member.managed !== first.managed)
        )
          throw new ValidationError({
            message: `Conflicting ${label} requirements for ${path} ${key} (${claims.map((c) => c.owner).join(", ")}). Review all owners together.`,
          });
      }
    }
    if (resource.kind === "json-property") {
      const keys = pointers.get(path) ?? new Set<string>();
      keys.add(resource.pointer);
      pointers.set(path, keys);
    }
    if (!resource.affected) continue;
    const group = groups.get(path) ?? [];
    group.push(resource);
    groups.set(path, group);
  }
  // A scalar cannot also be another claim's parent, even during a transfer.
  for (const [path, keys] of pointers)
    for (const pointer of keys)
      for (let i = pointer.indexOf("/", 1); i >= 0; i = pointer.indexOf("/", i + 1))
        if (keys.has(pointer.slice(0, i)))
          throw new ValidationError({
            message: `Overlapping jsonProperties at ${path} ${pointer}.`,
          });
  return groups;
}

type Evidence = { raw: string; matchesOld: boolean; matchesNext: boolean };
type Decision = {
  action: MemberAction;
  owners: string[];
  managed: boolean;
  write?: string | null;
  diff?: string;
};

// Editors supply semantic equality and the exact source representation.
// Only an intact member created by Regpick can be replaced or deleted.
// Here null means deletion. A JSON null value is the source string "null".
export function decideMember(
  resource: Member,
  local: Evidence | undefined,
  render: (value: ReturnType<typeof requirement>["value"]) => string,
): Decision | undefined {
  const { previous, next } = resource;
  const owners = next.map((c) => c.owner).sort();
  const former = new Set(previous.map((c) => c.owner));
  const added = owners.some((owner) => !former.has(owner));
  const old = previous.length ? requirement(previous[0]) : undefined;
  const incoming = next.length ? requirement(next[0]) : undefined;
  const managed = old?.managed ?? false;
  const intact = old?.managed && local?.raw === render(old.value);
  const result = (action: Decision["action"], owned = managed, write?: string | null): Decision => {
    const diff =
      write === undefined
        ? undefined
        : [...(local ? ["- " + local.raw] : []), ...(write ? ["+ " + write] : [])].join("\n");
    return { action, owners, managed: owned, write, ...(diff && { diff }) };
  };

  if (!incoming) {
    if (intact) return result("delete", false, null);
    return result(managed ? "keep_modified" : "keep_existing", false);
  }
  if (!old && !local) return result("create", true, render(incoming.value));
  if (old && old.value === incoming.value && !added) {
    if (!local?.matchesOld || (managed && !intact)) return result("keep_modified");
    return result(next.length < previous.length ? "release" : "preserve");
  }
  if (local?.matchesNext) return intact ? result("share") : result("keep_existing", false);
  if (intact) return result("replace", true, render(incoming.value));
  return undefined;
}

// Keys use different tuple lengths for CSS and JSON. Preserve record identity
// for unaffected owners so reconciliation cannot widen a selective update.
export function reconcileMembers(
  proposed: RegpickLockfile,
  ownership: ReadonlyMap<string, boolean>,
) {
  if (!ownership.size) return proposed;
  function reconcile<T extends { managed: boolean }>(
    members: readonly T[] | undefined,
    key: (v: T) => string,
  ) {
    if (!members) return;
    const updated = members.map((v) => {
      const managed = ownership.get(key(v)) ?? v.managed;
      return managed === v.managed ? v : { ...v, managed };
    });
    return updated.some((v, i) => v !== members[i]) ? updated : undefined;
  }
  const next = { ...proposed, components: { ...proposed.components } };
  for (const [owner, record] of Object.entries(proposed.components)) {
    const cssVariables = reconcile(record.cssVariables, cssKey);
    const jsonProperties = reconcile(record.jsonProperties, propertyKey);
    if (cssVariables || jsonProperties)
      next.components[owner] = {
        ...record,
        ...(cssVariables && { cssVariables }),
        ...(jsonProperties && { jsonProperties }),
      };
  }
  return next;
}
