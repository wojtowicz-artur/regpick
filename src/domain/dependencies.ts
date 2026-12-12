import path from "node:path";
import { Range } from "semver";
import type { DependencyPlan } from "./models/plan.js";
import type { DependencyIssue } from "./models/results.js";
import { intersectRanges } from "./versionRanges.js";

type ComponentPackages = Partial<DependencyPlan> & { name: string; source?: string };
type Requirement = DependencyIssue["requirements"][number];

// A manifest may supply package specs, never package manager flags.
export function isPackageSpec(spec: string) {
  const value = spec.trim();
  return value.length > 0 && !value.startsWith("-") && !spec.includes("\0") && !/[\r\n]/.test(spec);
}

function parseSpec(spec: string) {
  // A named spec can contain more @ signs, slashes or spaces after the name.
  // Leave standalone paths, URLs and Git shorthands to the package manager.
  const match = /^((?:@[\w.~-]+\/)?[\w.~-]+)(?:@(.*))?$/.exec(spec);
  if (!match || /^git@[^:]+:/.test(spec)) return { name: spec, version: undefined };
  // npm treats a trailing @ as an unspecified version.
  return { name: match[1], version: match[2]?.trim() ? match[2] : undefined };
}

// For a standalone path or URL the manager learns the name from the source
// and writes it as a key in package.json. Match that source without guessing
// a package name from a directory, a repository or a workspace wildcard.
function sourceKey(spec: string) {
  if (spec.startsWith("file:") && !spec.startsWith("file://"))
    return "file:" + path.normalize(spec.slice(5));
  if (/^(?:\.{1,2}[\\/]|\/|[a-z]:[\\/])/i.test(spec)) return "file:" + path.normalize(spec);
  if (
    /^(?:https?:\/\/|git(?:\+[\w.-]+)?:\/\/|git@[^:]+:|(?:github|gitlab|bitbucket|link|portal|file):|[\w.-]+\/)/i.test(
      spec,
    )
  )
    return spec;
}

function resolveVersion(requirements: Requirement[], declared?: string) {
  const versions = new Set(requirements.map((r) => r.version).filter((v) => v !== undefined));
  if (!versions.size) return {};
  if (declared !== undefined) versions.add(declared);
  const ranges: Range[] = [];
  const opaque: string[] = [];
  for (const version of versions) {
    try {
      ranges.push(new Range(version));
    } catch {
      opaque.push(version);
    }
  }
  const common = ranges.length ? intersectRanges(ranges) : undefined;
  if (ranges.length && !common) return { reason: "incompatible" as const };
  if (opaque.length && versions.size > 1) {
    // Don't silently replace e.g. a project's workspace link with a registry version.
    return { reason: declared === undefined ? ("ambiguous" as const) : ("unverified" as const) };
  }
  return { version: opaque[0] ?? common };
}

function packageNames(plans: Iterable<Partial<DependencyPlan>>) {
  const names = new Set<string>();
  for (const plan of plans) {
    for (const spec of plan.dependencies ?? []) names.add(parseSpec(spec).name);
    for (const spec of plan.devDependencies ?? []) names.add(parseSpec(spec).name);
  }
  return names;
}

// Check every affected package against the whole proposed lockfile. Only
// newly requested packages may trigger an install during an update.
export function planDependencies(
  components: readonly ComponentPackages[],
  declared: ReadonlyMap<string, string>,
  selection?: {
    check: Iterable<Partial<DependencyPlan>>;
    install: readonly DependencyPlan[];
  },
) {
  const checked = selection && packageNames(selection.check);
  const requested = selection && packageNames(selection.install);
  const sources = new Set(Array.from(declared.values(), sourceKey));
  const groups = new Map<string, { kind: keyof DependencyPlan; requirements: Requirement[] }>();
  for (const kind of ["dependencies", "devDependencies"] as const) {
    for (const component of components) {
      for (const spec of new Set(component[kind])) {
        const { name, version } = parseSpec(spec);
        if (checked && !checked.has(name)) continue;
        if (version === undefined) {
          const source = sourceKey(spec);
          if (source && sources.has(source)) continue;
        }
        const group = groups.get(name) ?? { kind, requirements: [] };
        group.requirements.push({ component: component.name, source: component.source, version });
        groups.set(name, group);
      }
    }
  }

  const packages: DependencyPlan = { dependencies: [], devDependencies: [] };
  const conflicts: DependencyIssue[] = [];
  const unverified: DependencyIssue[] = [];
  for (const [name, { kind, requirements }] of groups) {
    const current = declared.get(name);
    const { version, reason } = resolveVersion(requirements, current);
    if (reason) {
      const issues = reason === "unverified" ? unverified : conflicts;
      issues.push({ package: name, declared: current, requirements, reason });
    } else if (current === undefined && (!requested || requested.has(name))) {
      packages[kind].push(version ? name + "@" + version : name);
    }
  }
  return { packages, conflicts, unverified };
}
