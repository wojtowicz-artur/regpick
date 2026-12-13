import { declarations } from "./cssVars.js";
import { posix } from "node:path";
import { isPackageSpec } from "@/domain/dependencies.js";
import { planDependencies } from "@/engine/resourcePlan.js";
import type { BuildIssue } from "@/domain/models/results.js";
import { isStatePath } from "@/domain/models/state.js";
import { moduleSpecifiers } from "@/domain/moduleSpecifiers.js";
import { registryGraph } from "@/domain/registryGraph.js";
import type { ShadcnLayout } from "./config.js";
import { installableItem, type ShadcnItem } from "./item.js";
import { prepareFile, rewriteImport, shorthandGroup } from "./transform.js";

// A build has no consumer project. Use a fixed, conventional src/ layout.
// In particular, never let a file in the author's app satisfy an import.
const aliases = {
  components: "@/components",
  ui: "@/components/ui",
  lib: "@/lib",
  hooks: "@/hooks",
  utils: "@/lib/utils",
};
const layout: ShadcnLayout = {
  aliases,
  src: true,
  rsc: true,
  directory: (key) => "src/" + aliases[key].slice(2),
};

type Problem = Omit<BuildIssue, "affected">;
export type BuildEntry = { name: string; item: ShadcnItem } | { name: string; problem: string };
type Module = { target: string; imports: string[] };

function prepare(entry: BuildEntry) {
  const name = entry.name;
  const files: Module[] = [];
  const problems: Problem[] = [];
  let item: ShadcnItem | undefined;
  if ("problem" in entry) {
    problems.push({ component: name, code: "invalid_build", message: entry.problem });
  } else {
    try {
      item = installableItem(entry.item);
    } catch (error) {
      problems.push({
        component: name,
        code: "unsupported_item",
        message: (error as Error).message,
      });
    }
  }
  if (item) {
    const specs = [...(item.dependencies ?? []), ...(item.devDependencies ?? [])];
    if (specs.some((spec) => !isPackageSpec(spec)))
      problems.push({
        component: name,
        code: "invalid_build",
        message: "Invalid package specification.",
      });
    for (const file of item.files) {
      let target: string;
      try {
        target = posix.normalize(prepareFile(file, layout).target);
        if (isStatePath(target) || target === "." || target.endsWith("/"))
          throw new Error("Invalid output file.");
      } catch {
        problems.push({
          component: name,
          code: "invalid_build",
          message: "Invalid file or unsupported installation target.",
          file: file.path,
        });
        continue;
      }
      try {
        // Parse each module once, independently of the number of roots using it.
        const imports = /\.[cm]?[jt]sx?$/i.test(target)
          ? [...new Set(moduleSpecifiers(file.content!, target).map(({ value }) => value))]
          : [];
        files.push({ target, imports });
      } catch {
        problems.push({
          component: name,
          code: "invalid_module",
          message: "Cannot parse module imports.",
          file: target,
        });
      }
    }
  }
  return { name, item, files, problems, registryDependencies: item?.registryDependencies ?? [] };
}

const extensions = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".d.ts"];
function candidates(file: string) {
  const stem = file.replace(/\.(?:jsx?|[cm]js)$/, "");
  if (stem !== file) {
    const suffixes = file.endsWith(".mjs")
      ? [".mts"]
      : file.endsWith(".cjs")
        ? [".cts"]
        : [".ts", ".tsx", ".jsx"];
    return [file, ...suffixes.map((extension) => stem + extension)];
  }
  return [file, ...extensions.flatMap((ext) => [file + ext, file + "/index" + ext])];
}

function localTarget(specifier: string, from: string, targets: ReadonlySet<string>) {
  const value = rewriteImport(specifier, layout, false, (name) =>
    shorthandGroup(name, layout, targets),
  );
  if (value.startsWith("./") || value.startsWith("../"))
    return posix.join(posix.dirname(from), value);
  if (/^@\/(?:components|lib|hooks)(?:\/|$)/.test(value)) return posix.join("src", value.slice(2));
}

type Import = { component: string; file: string; specifier: string };
type Providers = { targets: Set<string>; owners: Map<string, Set<string>> };
type Installation = { targets: Set<string>; outside: Set<string> };

function checkImport(
  ref: Import,
  scope: Installation,
  catalog: Providers,
): Problem | "external" | undefined {
  const { component, file, specifier } = ref;
  let local: string | undefined;
  try {
    local = localTarget(specifier, file, scope.targets);
  } catch {
    return { code: "invalid_module", component, file, message: "Unsupported registry import." };
  }
  if (!local || local === "src/lib/utils") return;
  const paths = candidates(local);
  if (paths.some((p) => scope.targets.has(p))) return;

  // A matching external item is a possible provider, not proof. Report that
  // import separately so consumers know what still needs to be resolved.
  const name = posix.basename(local).replace(/\.[cm]?[jt]sx?$/i, "");
  if (scope.outside.has(name)) return "external";

  // Registry shorthand can change from components to ui once the missing
  // item is included. Only use the complete catalog to suggest a repair.
  const global = localTarget(specifier, file, catalog.targets);
  if (global && global !== local) paths.push(...candidates(global));
  const providers = new Set(paths.flatMap((p) => [...(catalog.owners.get(p) ?? [])]));
  if (providers.size > 1)
    return {
      ...ref,
      code: "ambiguous_import",
      message: "Multiple possible providers: " + [...providers].join(", ") + ".",
    };
  const [dependency] = providers;
  return {
    ...ref,
    code: "missing_import",
    ...(dependency && { dependency }),
    message: dependency
      ? "Add " + dependency + " to registryDependencies of " + component + "."
      : "No file provides this import. Check the target or declare the missing registry dependency.",
  };
}

type Prepared = ReturnType<typeof prepare>;
function providers(nodes: Prepared[]): Providers {
  const owners = new Map<string, Set<string>>();
  for (const node of nodes)
    for (const { target } of node.files) {
      const names = owners.get(target) ?? new Set<string>();
      names.add(node.name);
      owners.set(target, names);
    }
  return { targets: new Set(owners.keys()), owners };
}

function installation(
  nodes: Prepared[],
  external: ReadonlySet<string>,
  report: (problem: Problem) => void,
) {
  const targets = new Set<string>();
  const outside = new Set<string>();
  const variables = new Map<string, string>();
  for (const node of nodes) {
    for (const { selector, name, value } of declarations(node.item?.cssVars ?? {})) {
      const key = selector + " " + name;
      if (variables.has(key) && variables.get(key) !== value)
        report({
          code: "build_conflict",
          component: node.name,
          message: "Conflicting cssVars requirements for " + key + ".",
        });
      variables.set(key, value);
    }
    for (const dep of node.registryDependencies)
      if (external.has(dep)) outside.add(dep.split("/")[1]);
    for (const { target } of node.files) {
      if (targets.has(target))
        report({
          code: "build_conflict",
          component: node.name,
          file: target,
          message: "Multiple files install to the same target.",
        });
      targets.add(target);
    }
  }
  return { targets, outside };
}

// The same loop can be reached through any vertex. Group all affected
// installations under one diagnostic without reversing the dependency edges.
function describeCycle(cycle: string[]): Problem {
  const members = cycle.slice(0, -1);
  const first = members.reduce((best, name, i) => (name < members[best] ? i : best), 0);
  const ordered = [...members.slice(first), ...members.slice(0, first), members[first]];
  return {
    code: "build_conflict",
    component: ordered[0],
    message: "Cyclic registry dependency: " + ordered.join(" -> "),
  };
}

// Test every included item as a standalone root, even for an explicit subset.
// A dependency can be supplied transitively. Count only roots whose own
// installation omits it, even when another root in this build supplies it.
export function checkBuild(
  entries: BuildEntry[],
  registry: string,
  selection?: ReadonlySet<string>,
) {
  const catalog = entries.map(prepare);
  const owners = providers(catalog);
  const requested = selection ? catalog.filter((node) => selection.has(node.name)) : catalog;
  const included = new Set(registryGraph(requested, catalog).ordered.map((node) => node.name));
  const nodes = catalog.filter((node) => included.has(node.name));
  const external = new Set(
    nodes
      .flatMap((node) => node.registryDependencies)
      .filter((dep) => !dep.startsWith(registry + "/")),
  );
  const externalImports = new Map<string, Import>();
  const issues = new Map<string, Problem & { affected: string[] }>();
  const blocked = new Set<string>();
  for (const root of nodes) {
    const report = (problem: Problem) => {
      const key = JSON.stringify(problem);
      const issue = issues.get(key) ?? { ...problem, affected: [] as string[] };
      if (issue.affected.at(-1) !== root.name) issue.affected.push(root.name);
      issues.set(key, issue);
      blocked.add(root.name);
    };
    const { ordered, missing, cycle } = registryGraph([root], nodes, external);
    for (const node of ordered) for (const problem of node.problems) report(problem);
    for (const { component, dependency } of missing)
      report({
        code: "invalid_build",
        component: component.name,
        dependency,
        message: "Missing registry dependency " + dependency + ".",
      });
    if (cycle) report(describeCycle(cycle));
    // An incomplete graph cannot prove a second, missing import.
    if (blocked.has(root.name)) continue;

    const scope = installation(ordered, external, report);
    const { conflicts } = planDependencies(
      ordered.map((node) => node.item!),
      new Map(),
    );
    for (const conflict of conflicts)
      report({
        code: "build_conflict",
        component: root.name,
        message: "Conflicting package versions for " + conflict.package + ".",
      });
    for (const { name: component, files } of ordered) {
      for (const { target: file, imports } of files)
        for (const specifier of imports) {
          const ref = { component, file, specifier };
          const finding = checkImport(ref, scope, owners);
          if (finding === "external") externalImports.set(JSON.stringify(ref), ref);
          else if (finding) report(finding);
        }
    }
  }
  return {
    included,
    issues: [...issues.values()],
    build: {
      registry,
      total: entries.length,
      checked: nodes.length,
      blocked: [...blocked],
      externalDependencies: [...external].sort(),
      externalImports: [...externalImports.values()],
    },
  };
}
