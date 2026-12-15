import { componentsSource, type ShadcnTransform } from "./namespaces.js";
import { cssKey, propertyKey } from "./resources.js";
import { registryId } from "./registrySource.js";
import { hasFileChanges } from "./updatePlan.js";
import type { JsxSuggestion, PluginUse } from "./models/results.js";
import type { MergeIssue } from "./merge.js";
import type { ComponentLockItem, RegpickLockfile } from "./models/state.js";
import type { RegistryItem } from "./models/registry.js";
import type { DependencyPlan, Write } from "./models/plan.js";

export type Snapshot = {
  resolved: string;
  hash: string | null;
  // Only track --from supplies a proof. Null means missing from the commit.
  installationHash?: string | null;
};
export type PreparedFile = {
  id: string;
  path: string;
  content: string;
  hash: string;
  before: Snapshot;
  resolveAlias?: (value: string) => string | undefined;
  shadcnTransform?: ShadcnTransform;
  needsInstallationCommit?: boolean;
  transforms?: readonly Extract<PluginUse, { type: "file-transform" }>[];
};
type FileAction = "create" | "replace" | "preserve" | "sync" | "conflict";
export type FileChange = PreparedFile & { mergeIssue?: MergeIssue; suggestion?: JsxSuggestion } & (
    | { action: FileAction }
    | { action: "merge"; mergedContent: string }
  );

// Keep the incoming hash and content separate from the customized bytes
// written to disk. The next update must compare against the registry.
export function plannedContent(file: FileChange) {
  return file.action === "merge" ? file.mergedContent : file.content;
}
export type ComponentChange = {
  sourcePlugin?: Extract<PluginUse, { type: "source" }>;
  source: string;
  item: RegistryItem;
  files: FileChange[];
  detached: string[];
  previous?: ComponentLockItem;
  record: ComponentLockItem;
  registryDependencies?: { current: string[] | null; planned: string[] };
  packages: DependencyPlan;
  changed: boolean;
};

export type InstalledComponents = Map<string, { key: string; record: ComponentLockItem }>;

// Keep the original storage key even when a name occurs in several registries.
// Index once per lockfile instead of scanning the entire project for each item.
export function indexComponents(state: RegpickLockfile, cwd: string) {
  const sources = new Map<string, InstalledComponents>();
  const bySource = (source: string) => {
    const id = registryId(source, cwd);
    let entries = sources.get(id);
    if (!entries) {
      entries = new Map();
      sources.set(id, entries);
    }
    return entries;
  };
  for (const [key, record] of Object.entries(state.components)) {
    if (!record.source) continue;
    const entries = bySource(record.source);
    const name = record.name ?? key;
    if (!entries.has(name)) entries.set(name, { key, record });
  }
  return bySource;
}

// An unchanged upstream file never needs a write, even if it was deleted locally.
// Only an explicit override may replace an independently edited file.
export function classifyFile(
  base: ComponentLockItem["files"][number] | undefined,
  local: string | null,
  incoming: string,
  overwrite: boolean,
): FileAction {
  if (base?.hash === incoming) return "preserve";
  if (local === incoming && base) return "sync";
  if (!overwrite && (base ? !base.hash || base.hash !== local : local !== null)) return "conflict";
  return local === null ? "create" : "replace";
}

const difference = (values: string[] = [], previous: string[] = []) =>
  values.filter((value) => !previous.includes(value));
const different = (a?: string[], b?: string[]) =>
  difference(a, b).length > 0 || difference(b, a).length > 0;

export function planComponent(
  source: string,
  item: RegistryItem,
  stored: ComponentLockItem | undefined,
  prepared: PreparedFile[],
  skipped: string[],
  command: "add" | "update",
  overwrite: boolean,
): ComponentChange {
  const previous = new Map(stored?.files.map((file) => [file.path, file]));
  const files = prepared.map((file): FileChange => {
    const base = previous.get(file.path);
    // A non-interactive add needs the same protection as update. Only explicit
    // consent (including a per-file choice) can replace an untracked file.
    const action =
      command === "add" && overwrite
        ? file.before.hash === null
          ? "create"
          : "replace"
        : classifyFile(base, file.before.hash, file.hash, overwrite);
    return { ...file, action };
  });
  const tracked: ComponentLockItem["files"] = files.map(({ path, hash, shadcnTransform }) => ({
    ...previous.get(path),
    path,
    hash,
    ...(shadcnTransform && { shadcnTransform }),
  }));
  const skip = new Set(skipped);
  for (const file of stored?.files ?? []) if (skip.has(file.path)) tracked.push(file);
  const paths = new Set(tracked.map((file) => file.path));
  const detached = (stored?.files ?? []).filter((old) => !paths.has(old.path)).map((f) => f.path);
  const {
    cssVariables: old = [],
    jsonProperties: previousProperties = [],
    ...existing
  } = stored ?? {};
  // Local annotations follow the same owner and document member across
  // reordering. The registry supplies the value and the engine decides ownership.
  const priorVariables = new Map(old.map((v) => [cssKey(v), v]));
  const priorProperties = new Map(previousProperties.map((v) => [propertyKey(v), v]));
  const cssVariables = (item.cssVariables ?? []).map((declaration) => ({
    ...priorVariables.get(cssKey(declaration)),
    ...declaration,
    managed: false,
  }));
  const jsonProperties = (item.jsonProperties ?? []).map((property) => ({
    ...priorProperties.get(propertyKey(property)),
    ...property,
    managed: false,
  }));
  const propertiesChanged =
    previousProperties.length !== jsonProperties.length ||
    previousProperties.some(({ path, pointer, value }, i) => {
      const current = jsonProperties[i];
      return path !== current.path || pointer !== current.pointer || value !== current.value;
    });
  const cssChanged =
    old.length !== cssVariables.length ||
    old.some((v, i) => {
      const next = cssVariables[i];
      return (
        v.path !== next.path ||
        v.selector !== next.selector ||
        v.name !== next.name ||
        v.value !== next.value
      );
    });
  const record: ComponentLockItem = {
    ...existing,
    ...(cssVariables.length ? { cssVariables } : {}),
    ...(jsonProperties.length ? { jsonProperties } : {}),
    ...(source === componentsSource && { shadcnImports: item.sourceMeta.shadcnImports }),
    name: item.name,
    source,
    version: item.version ?? stored?.version ?? "0.0.0",
    installedAt: stored?.installedAt ?? "",
    files: tracked,
    skippedPaths: skipped.filter((p) => !previous.has(p)),
    dependencies: item.dependencies ?? [],
    devDependencies: item.devDependencies ?? [],
    registryDependencies: item.registryDependencies ?? [],
  };
  // An absent list in a legacy record is different from a verified empty
  // list. Record it even when the version and every file are unchanged.
  const current = stored?.registryDependencies;
  const planned = record.registryDependencies ?? [];
  const registryDependenciesChanged = stored
    ? current === undefined || different(current, planned)
    : planned.length > 0;
  return {
    source,
    item,
    previous: stored,
    record,
    registryDependencies: registryDependenciesChanged
      ? { current: current ?? null, planned }
      : undefined,
    files,
    detached,
    packages: {
      dependencies: difference(item.dependencies, command === "update" ? stored?.dependencies : []),
      devDependencies: difference(
        item.devDependencies,
        command === "update" ? stored?.devDependencies : [],
      ),
    },
    changed:
      (command === "add" &&
        ((!cssVariables.length && !jsonProperties.length) ||
          files.some((file) => file.action !== "preserve") ||
          !!item.dependencies?.length ||
          !!item.devDependencies?.length)) ||
      cssChanged ||
      propertiesChanged ||
      !stored ||
      hasFileChanges(stored, tracked) ||
      record.version !== (stored.version ?? "0.0.0") ||
      different(record.dependencies, stored.dependencies) ||
      different(record.devDependencies, stored.devDependencies) ||
      registryDependenciesChanged ||
      different(record.skippedPaths, stored.skippedPaths),
  };
}

// v3 preserves existing map keys for consumers. Component identity comes from
// source + name, so a second "button" can safely use a different storage key.
export function buildChangeSet(
  cwd: string,
  previous: RegpickLockfile,
  changes: ComponentChange[],
  installedAt: string,
) {
  const next: RegpickLockfile = {
    ...previous,
    components: { ...previous.components },
  };
  const candidates: FileCandidate[] = [];
  const bySource = indexComponents(previous, cwd);
  for (const change of changes) {
    const name = change.item.name;
    const entries = bySource(change.source);
    const existing = entries.get(name);
    let key = existing?.key ?? name;
    if (!existing) {
      for (let i = 2; Object.hasOwn(next.components, key); i++) key = `${name}#${i}`;
    }
    const record = { ...change.record, installedAt };
    entries.set(name, { key, record });
    Object.defineProperty(next.components, key, {
      value: record,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    for (const file of change.files) candidates.push({ operation: "install", owner: key, file });
  }
  return { cwd, previous, next: withResourceVersion(next), changes, candidates };
}
export function withResourceVersion(state: RegpickLockfile): RegpickLockfile {
  // A v3 writer must never silently discard the obligations of a shared owner.
  const records = Object.values(state.components);
  if (records.some((record) => record.jsonProperties?.length))
    return { ...state, lockfileVersion: 5 };
  const shared = records.some((record) => record.cssVariables?.length);
  return { ...state, lockfileVersion: shared ? 4 : 3 };
}
export type FileCandidate = {
  readonly operation: "install";
  readonly owner: string;
  readonly file: FileChange;
};
export type ChangeSet = Omit<ReturnType<typeof buildChangeSet>, "candidates"> & {
  mutations: ReadonlyMap<FileChange, Write>;
};
