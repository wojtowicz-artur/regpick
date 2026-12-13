import { isCodeImport, missingImport, moduleCandidates, relativeModule } from "./localImports.js";
import type { BuildIssue } from "./models/results.js";
import type { InstallPlan, PlannedWrite } from "./models/plan.js";
import { moduleSpecifiers } from "./moduleSpecifiers.js";

export function relativeImports(content: string, file: string) {
  const specifiers = new Set(moduleSpecifiers(content, file).map(({ value }) => value));
  return [...specifiers].flatMap((specifier) => {
    const target = relativeModule(file, specifier);
    return target ? [{ specifier, target }] : [];
  });
}

// A file made available by installing a second, independent root cannot
// satisfy this component's contract. Never consult the author's filesystem.
export function registryImportIssues(
  { plannedWrites: writes, selectedItems: items }: InstallPlan,
  imports: ReadonlyMap<PlannedWrite, ReturnType<typeof relativeImports>>,
) {
  const owners = new Map(writes.map((write) => [write.relativeTarget, write.item.name]));
  // Walk reverse edges only for imports without a direct provider. A root
  // can satisfy a child's import through another branch of its own graph.
  const parents = new Map<string, string[]>();
  for (const item of items) {
    for (const dependency of item.registryDependencies ?? []) {
      const list = parents.get(dependency) ?? [];
      list.push(item.name);
      parents.set(dependency, list);
    }
  }
  function consumers(roots: Iterable<string>) {
    const seen = new Set(roots);
    for (const name of seen) for (const parent of parents.get(name) ?? []) seen.add(parent);
    return seen;
  }
  const issues: BuildIssue[] = [];
  for (const write of writes) {
    const specifiers = imports.get(write);
    if (!specifiers) continue;
    const { item, relativeTarget: file } = write;
    for (const { specifier, target } of specifiers) {
      const providers = new Set(moduleCandidates(target).flatMap((path) => owners.get(path) ?? []));
      if (providers.has(item.name) || (!providers.size && !isCodeImport(target))) continue;
      if (item.registryDependencies?.some((dep) => providers.has(dep))) continue;
      const supplied = consumers(providers);
      if (supplied.has(item.name)) continue;
      const affected = [...consumers([item.name])].filter((name) => !supplied.has(name)).sort();
      issues.push({
        ...missingImport({ component: item.name, file, specifier }, providers),
        affected,
      });
    }
  }
  return issues;
}
