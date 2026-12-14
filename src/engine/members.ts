import type { RegpickLockfile } from "@/domain/models/state.js";
import {
  cssKey,
  proposedOwners,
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
export function groupMembers<R extends Member>(
  resources: Iterable<R>,
  onDisagreement?: (member: R) => void,
) {
  return inspectMembers(
    resources,
    (message) => {
      throw new ValidationError({ message });
    },
    onDisagreement,
  );
}

export function inspectMembers<R extends Member>(
  resources: Iterable<R>,
  report: (message: string) => void,
  onDisagreement?: (member: R) => void,
) {
  const groups = new Map<string, R[]>();
  const pointers = new Map<string, Set<string>>();
  for (const resource of resources) {
    const { path } = resource;
    const label = resource.kind === "css-variable" ? "cssVars" : "jsonProperties";
    const key =
      resource.kind === "css-variable" ? resource.selector + " " + resource.name : resource.pointer;
    let disagreement = false;
    for (const claims of [resource.previous, resource.next]) {
      let conflict = false;
      const owners = new Set<string>();
      for (const claim of claims) {
        if (owners.has(claim.owner))
          report(`Duplicate ${label} claim for ${key} in ${claim.owner} (${path}).`);
        owners.add(claim.owner);
        const first = requirement(claims[0]);
        const member = requirement(claim);
        if (onDisagreement && claims === resource.next && member.value !== first.value) {
          disagreement = true;
          continue;
        }
        if (
          member.value !== first.value ||
          (claims === resource.previous && member.managed !== first.managed)
        )
          conflict = true;
      }
      if (conflict)
        report(
          `Conflicting ${label} requirements for ${path} ${key} (${claims.map((c) => c.owner).join(", ")}). Review all owners together.`,
        );
    }
    if (resource.kind === "json-property") {
      const keys = pointers.get(path) ?? new Set<string>();
      keys.add(resource.pointer);
      pointers.set(path, keys);
    }
    if (disagreement) onDisagreement?.(resource);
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
          report(`Overlapping jsonProperties at ${path} ${pointer}.`);
  return groups;
}

type Evidence = { raw: string; matchesOld: boolean; matchesNext: boolean };
// The action determines the only permitted edit. A write always carries
// serialized content (including the string "null"). Deleting a member never
// grants permission to delete its containing document.
type Retained = Exclude<MemberAction, "create" | "replace" | "delete">;
export type MemberDecision = { readonly owners: readonly string[] } & (
  | { readonly action: Retained; readonly managed: boolean }
  | {
      readonly action: "create" | "replace";
      readonly managed: true;
      readonly content: string;
      readonly diff: string;
    }
  | { readonly action: "delete"; readonly managed: false; readonly diff: string }
);

// An explicit local choice releases management for all owners. A subsequent
// removal must never delete that value, even if it matches a later version.
export function resolveMember(
  resource: Member,
  raw: string | undefined,
  choice: "local" | "registry",
): MemberDecision {
  const owners = proposedOwners(resource);
  if (choice === "local") return { action: "keep_modified", owners, managed: false };
  const content = incomingContent(resource);
  return raw === undefined
    ? { action: "create", owners, managed: true, content, diff: "+ " + content }
    : { action: "replace", owners, managed: true, content, diff: "- " + raw + "\n+ " + content };
}

export function incomingContent(resource: Member) {
  return resource.kind === "css-variable"
    ? resource.name + ": " + resource.next[0].variable.value + ";"
    : JSON.stringify(resource.next[0].property.value);
}

// Editors supply semantic equality and the exact source representation.
// Only an intact member created by Regpick can be replaced or deleted.
export function decideMember(
  resource: Member,
  local: Evidence | undefined,
  render: (value: ReturnType<typeof requirement>["value"]) => string,
): MemberDecision | undefined {
  const { previous, next } = resource;
  const owners = proposedOwners(resource);
  const former = new Set(previous.map((c) => c.owner));
  const added = owners.some((owner) => !former.has(owner));
  const old = previous.length ? requirement(previous[0]) : undefined;
  const incoming = next.length ? requirement(next[0]) : undefined;
  const managed = old?.managed ?? false;
  const intact = old?.managed && local && local.raw === render(old.value);
  const keep = (action: Retained, owned = managed): MemberDecision => ({
    action,
    owners,
    managed: owned,
  });
  if (!incoming) {
    if (intact) return { action: "delete", owners, managed: false, diff: "- " + local.raw };
    return keep(managed ? "keep_modified" : "keep_existing", false);
  }
  if (!old && !local) {
    const content = render(incoming.value);
    return { action: "create", owners, managed: true, content, diff: "+ " + content };
  }
  if (old && old.value === incoming.value && !added) {
    if (!local?.matchesOld || (managed && !intact)) return keep("keep_modified");
    return keep(next.length < previous.length ? "release" : "preserve");
  }
  if (local?.matchesNext) return intact ? keep("share") : keep("keep_existing", false);
  if (!intact) return undefined;
  const content = render(incoming.value);
  return {
    action: "replace",
    owners,
    managed: true,
    content,
    diff: "- " + local.raw + "\n+ " + content,
  };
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
