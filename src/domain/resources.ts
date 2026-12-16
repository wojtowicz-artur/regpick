import type {
  InstalledComponent,
  CssVariable,
  OwnedJsonProperty,
  ProjectState,
} from "./models/state.js";
import type { JsonProperty } from "./jsonProperties.js";
import type { DependencyPlan } from "./models/plan.js";

// An owner is a lockfile key. Display names alone can collide across sources.
// The two sides describe requirements, never permission to write or uninstall.
type Claim = { owner: string };
type ResourceState<Identity, Evidence extends Claim> = Readonly<
  Identity & {
    previous: readonly Readonly<Evidence>[];
    next: readonly Readonly<Evidence>[];
    affected: boolean;
  }
>;

type Building<R extends Resource> = Omit<R, "previous" | "next" | "affected"> & {
  previous: R["previous"][number][];
  next: R["next"][number][];
  affected: boolean;
};

type FileClaim = Claim & { file: InstalledComponent["files"][number] };
type VariableClaim = Claim & { variable: CssVariable };
type PropertyIdentity = Pick<OwnedJsonProperty, "path" | "pointer">;
export type PropertyResource = ResourceState<
  { kind: "json-property" } & PropertyIdentity,
  Claim & { property: OwnedJsonProperty }
>;
export const propertyKey = (v: PropertyIdentity) => JSON.stringify([v.path, v.pointer]);

type PackageClaim = Claim & {
  section: keyof DependencyPlan;
  component: string;
  source?: string;
  version?: string;
};

type VariableIdentity = Pick<CssVariable, "path" | "selector" | "name">;
export type FileResource = ResourceState<{ kind: "file"; path: string }, FileClaim>;
export type VariableResource = ResourceState<
  { kind: "css-variable" } & VariableIdentity,
  VariableClaim
>;
export type PackageResource = ResourceState<{ kind: "package"; name: string }, PackageClaim>;
export type Resource = FileResource | VariableResource | PropertyResource | PackageResource;

// A package can be required by the same component in both dependency sections.
// Use lockfile keys so equal display names across sources remain distinct.
export function proposedOwners(resource: Resource): string[] {
  return [...new Set(resource.next.map(({ owner }) => owner))].sort();
}

export type ResourceIndex = {
  files: ReadonlyMap<string, FileResource>;
  properties: ReadonlyMap<string, PropertyResource>;
  variables: ReadonlyMap<string, VariableResource>;
  packages: ReadonlyMap<string, PackageResource>;
};

export const cssKey = (v: VariableIdentity) => JSON.stringify([v.path, v.selector, v.name]);

export function parseSpec(spec: string) {
  // A named spec can contain more @ signs, slashes or spaces after the name.
  // Leave standalone paths, URLs and Git shorthands to the package manager.
  const match = /^((?:@[\w.~-]+\/)?[\w.~-]+)(?:@(.*))?$/.exec(spec);
  if (!match || /^git@[^:]+:/.test(spec)) return { name: spec, version: undefined };
  // npm treats a trailing @ as an unspecified version.
  return { name: match[1], version: match[2]?.trim() ? match[2] : undefined };
}

type Side = "previous" | "next";
type PackageOwner = Partial<DependencyPlan> & { name?: string; source?: string };
type Entry = readonly [string, PackageOwner];
export type ComponentPackages = PackageOwner & { name: string };

// The four resource kinds differ in identity and evidence. Every claim
// participates in the same ordered pair of snapshots, even for an unchanged owner.
function addClaim<R extends Resource>(
  index: Map<string, Building<R>>,
  key: string,
  identity: Omit<R, "previous" | "next" | "affected">,
  side: Side,
  claim: R["next"][number],
  changed: boolean,
) {
  let resource = index.get(key);
  if (!resource) {
    resource = { ...identity, previous: [], next: [], affected: false };
    index.set(key, resource);
  }
  resource[side].push(claim);
  resource.affected ||= changed;
}

function collectPackages(
  resources: Map<string, Building<PackageResource>>,
  entries: readonly Entry[],
  side: Side,
  affected: (owner: string) => boolean,
) {
  // Preserve command order and prefer a runtime dependency when both sections
  // request it. One component can contribute multiple distinct ranges.
  for (const section of ["dependencies", "devDependencies"] as const) {
    for (const [owner, item] of entries) {
      for (const spec of new Set(item[section])) {
        const { name, version } = parseSpec(spec);
        addClaim<PackageResource>(
          resources,
          name,
          { kind: "package", name },
          side,
          {
            owner,
            section,
            component: item.name ?? owner,
            source: item.source,
            version,
          },
          affected(owner),
        );
      }
    }
  }
}

// A registry validation has no previous installation. Keep the same grouping
// and order as a consumer plan without inventing file or lockfile evidence.
export function registryPackages(
  components: readonly ComponentPackages[],
): ReadonlyMap<string, PackageResource> {
  const resources = new Map<string, Building<PackageResource>>();
  collectPackages(
    resources,
    components.map((item, i) => [String(i), item]),
    "next",
    () => true,
  );
  return resources;
}

function collectProperties(
  properties: Map<string, Building<PropertyResource>>,
  entries: readonly OwnedJsonProperty[],
  owner: string,
  side: Side,
  changed: boolean,
) {
  for (const property of entries) {
    const { path, pointer } = property;
    addClaim<PropertyResource>(
      properties,
      propertyKey(property),
      { kind: "json-property", path, pointer },
      side,
      { owner, property },
      changed,
    );
  }
}

function collectVariables(
  variables: Map<string, Building<VariableResource>>,
  entries: readonly CssVariable[],
  owner: string,
  side: Side,
  changed: boolean,
) {
  for (const variable of entries) {
    const { path, selector, name } = variable;
    addClaim<VariableResource>(
      variables,
      cssKey(variable),
      { kind: "css-variable", path, selector, name },
      side,
      { owner, variable },
      changed,
    );
  }
}

// A registry author checks the same constraints without a consumer file.
export function registryMembers(
  items: readonly {
    name: string;
    jsonProperties?: readonly JsonProperty[];
    cssVariables?: readonly Omit<CssVariable, "managed">[];
  }[],
) {
  const properties = new Map<string, Building<PropertyResource>>();
  const variables = new Map<string, Building<VariableResource>>();
  for (const item of items) {
    const declarations = (item.jsonProperties ?? []).map((property) => ({
      ...property,
      managed: false,
    }));
    const tokens = (item.cssVariables ?? []).map((variable) => ({ ...variable, managed: false }));
    collectProperties(properties, declarations, item.name, "next", true);
    collectVariables(variables, tokens, item.name, "next", true);
  }
  return { properties, variables };
}

export function indexResources(previous: ProjectState, next: ProjectState): ResourceIndex {
  const files = new Map<string, Building<FileResource>>();
  const properties = new Map<string, Building<PropertyResource>>();
  const variables = new Map<string, Building<VariableResource>>();
  const packages = new Map<string, Building<PackageResource>>();
  const before = Object.entries(previous.components);
  const after = previous === next ? before : Object.entries(next.components);
  // Inspection checks all owners. Planning reuses untouched component records.
  const affected = (key: string) =>
    previous === next || previous.components[key] !== next.components[key];

  function collect(entries: [string, InstalledComponent][], side: Side) {
    for (const [owner, record] of entries) {
      const changed = affected(owner);
      for (const file of record.files) {
        addClaim<FileResource>(
          files,
          file.path,
          { kind: "file", path: file.path },
          side,
          { owner, file },
          changed,
        );
      }
      collectProperties(properties, record.jsonProperties ?? [], owner, side, changed);
      collectVariables(variables, record.cssVariables ?? [], owner, side, changed);
    }
  }
  collect(before, "previous");
  collect(after, "next");
  // The next state determines install order, even after a reorder or removal.
  collectPackages(packages, after, "next", affected);
  collectPackages(packages, before, "previous", affected);
  return { files, variables, properties, packages };
}
