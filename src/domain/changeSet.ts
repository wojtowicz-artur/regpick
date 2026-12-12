import path from "node:path";
import { hasFileChanges } from "./updatePlan.js";
import type {
  ComponentLockItem,
  DependencyPlan,
  RegistryItem,
  RegpickLockfile,
} from "./models/index.js";

export type Snapshot = { resolved: string; hash: string | null };
export type PreparedFile = {
  id: string;
  path: string;
  content: string;
  hash: string;
  before: Snapshot;
};
export type FileChange = PreparedFile & {
  action: "create" | "replace" | "preserve" | "sync" | "conflict";
};
export type ComponentChange = {
  source: string;
  item: RegistryItem;
  files: FileChange[];
  detached: string[];
  record: ComponentLockItem;
  packages: DependencyPlan;
  changed: boolean;
};

export function registryId(source: string, cwd: string) {
  return /^[a-z][\w+.-]*:\/\//i.test(source) ? source : path.resolve(cwd, source);
}

export function findComponent(
  previous: RegpickLockfile,
  cwd: string,
  source: string,
  name: string,
) {
  const identity = registryId(source, cwd);
  return Object.entries(previous.components).find(
    ([key, record]) =>
      (record.name ?? key) === name && record.source && registryId(record.source, cwd) === identity,
  );
}

// An unchanged upstream file never needs a write, even if it was deleted locally.
// Only an explicit override may replace an independently edited file.
export function classifyFile(
  base: ComponentLockItem["files"][number] | undefined,
  local: string | null,
  incoming: string,
  overwrite: boolean,
): FileChange["action"] {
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
    // Initial add has already applied the user's existing-file policy.
    const action =
      command === "add" && (!base || overwrite)
        ? file.before.hash === null
          ? "create"
          : "replace"
        : classifyFile(base, file.before.hash, file.hash, overwrite);
    return { ...file, action };
  });
  const tracked: ComponentLockItem["files"] = files.map(({ path, hash }) => ({ path, hash }));
  for (const file of stored?.files ?? []) if (skipped.includes(file.path)) tracked.push(file);
  const detached = (stored?.files ?? [])
    .filter((old) => !tracked.some((f) => f.path === old.path))
    .map((f) => f.path);
  const record: ComponentLockItem = {
    ...stored,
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
  return {
    source,
    item,
    record,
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
      command === "add" ||
      !stored ||
      hasFileChanges(stored, tracked) ||
      record.version !== (stored.version ?? "0.0.0") ||
      different(record.dependencies, stored.dependencies) ||
      different(record.devDependencies, stored.devDependencies) ||
      different(record.registryDependencies, stored.registryDependencies) ||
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
  const next: RegpickLockfile = { lockfileVersion: 3, components: { ...previous.components } };
  const mutations: FileChange[] = [];
  for (const change of changes) {
    const name = change.item.name;
    const existing = findComponent(next, cwd, change.source, name);
    let key = existing?.[0] ?? name;
    if (!existing) {
      for (let i = 2; Object.hasOwn(next.components, key); i++) key = `${name}#${i}`;
    }
    Object.defineProperty(next.components, key, {
      value: { ...change.record, installedAt },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    mutations.push(
      ...change.files.filter((file) => file.action === "create" || file.action === "replace"),
    );
  }
  return { cwd, previous, next, changes, output: { mutations, additionalDeps: [] } };
}
export type ChangeSet = ReturnType<typeof buildChangeSet>;
