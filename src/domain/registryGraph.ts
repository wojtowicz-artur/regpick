import type { ComponentLockItem, RegpickLockfile } from "./models/state.js";
import { registryId } from "./registrySource.js";

type Node = { name: string; registryDependencies?: readonly string[] };

// Visit dependencies before consumers, keeping an explicit stack so a long
// chain can be inspected without growing the JavaScript call stack.
export function registryGraph<T extends Node>(
  roots: readonly T[],
  items: readonly T[],
  retained?: ReadonlySet<string>,
) {
  const available = new Map(items.map((item) => [item.name, item]));
  const resolved = new Map<string, T>();
  const missing: { component: T; dependency: string }[] = [];
  const active = new Map<string, number>();
  const stack: { node: T; index: number }[] = [];
  let cycle: string[] | undefined;
  const enter = (node: T) => {
    active.set(node.name, stack.length);
    stack.push({ node, index: 0 });
  };
  for (const root of roots) {
    if (resolved.has(root.name)) continue;
    enter(root);
    while (stack.length) {
      const current = stack[stack.length - 1];
      const dependency = current.node.registryDependencies?.[current.index++];
      if (dependency === undefined) {
        resolved.set(current.node.name, current.node);
        active.delete(current.node.name);
        stack.pop();
        continue;
      }
      if (resolved.has(dependency) || retained?.has(dependency)) continue;
      const start = active.get(dependency);
      if (start !== undefined) {
        cycle ??= [...stack.slice(start).map(({ node }) => node.name), dependency];
        continue;
      }
      const target = available.get(dependency);
      if (target) enter(target);
      else missing.push({ component: current.node, dependency });
    }
  }
  return { ordered: [...resolved.values()], missing, cycle };
}

type Named = ComponentLockItem & { name: string };

// The incoming manifest and the installed version can both be acyclic even
// though mixing their records via --exclude or a skipped file creates a cycle.
// The proposed lockfile shares unchanged records with the previous one.
export function installedGraph(cwd: string, state: RegpickLockfile, previous?: RegpickLockfile) {
  const components: Named[] = [];
  const groups = new Map<string, { source: string; items: Named[]; roots: Named[] }>();
  for (const [key, record] of Object.entries(state.components)) {
    const item = { ...record, name: record.name ?? key };
    components.push(item);
    if (!record.source) continue;
    const id = registryId(record.source, cwd);
    const group = groups.get(id) ?? { source: record.source, items: [], roots: [] };
    groups.set(id, group);
    group.items.push(item);
    if (previous?.components[key] !== record) group.roots.push(item);
  }

  const required: Named[] = [];
  const cycles: { source: string; cycle: string[] }[] = [];
  const missing: { component: { name: string; source: string }; dependency: string }[] = [];
  for (const { source, items, roots } of groups.values()) {
    if (!roots.length) continue;
    const graph = registryGraph(roots, items);
    if (graph.cycle) cycles.push({ source, cycle: graph.cycle });
    for (const { component, dependency } of graph.missing)
      missing.push({
        component: { name: component.name, source: component.source ?? source },
        dependency,
      });
    for (const item of graph.ordered) required.push(item);
  }
  return { components, required, cycles, missing };
}
