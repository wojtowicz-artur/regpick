import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Include type-only imports. A type cycle used to couple the public plugin API
// to the schema that validates those plugins.
function sourceGraph() {
  const edges = new Map<string, string[]>();
  const external = new Map<string, string[]>();
  for (const name of readdirSync("src", { recursive: true, encoding: "utf8" })) {
    const file = name.split(path.sep).join("/");
    if (file.includes("__tests__/")) continue;
    if (file.endsWith(".json")) edges.set(file, []);
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(path.join("src", file), "utf8");
    const imports = ts.preProcessFile(source, true, true).importedFiles;
    external.set(
      file,
      imports
        .map(({ fileName }) => fileName)
        .filter((name) => !name.startsWith("@/") && !name.startsWith(".")),
    );
    const local = imports.flatMap(({ fileName }) => {
      if (!fileName.startsWith("@/") && !fileName.startsWith(".")) return [];
      const target = fileName.startsWith("@/")
        ? fileName.slice(2)
        : path.posix.join(path.posix.dirname(file), fileName);
      return [target.replace(/\.js$/, ".ts")];
    });
    edges.set(file, local);
  }
  return { graph: edges, external };
}

const { graph, external } = sourceGraph();

it("keeps resource planning and release review independent of filesystem, network and process adapters", () => {
  const seen = new Set<string>();
  function visit(file: string) {
    if (seen.has(file)) return;
    seen.add(file);
    for (const name of external.get(file) ?? [])
      expect(name, file).not.toMatch(
        /^(?:(?:node:)?(?:fs|child_process|http|https|net|tls|worker_threads)|execa|undici)(?:\/|$)/,
      );
    for (const target of graph.get(file) ?? []) visit(target);
  }
  for (const file of graph.keys())
    if (
      file.startsWith("domain/") ||
      file.startsWith("engine/") ||
      file.startsWith("review/") ||
      file === "review.ts"
    )
      visit(file);
});

it("keeps the SDK independent and the domain free of adapters", () => {
  const allowed: Record<string, string[]> = {
    // Root entry points and adapters are also part of the graph.
    "bootstrap.ts": [
      "configuration",
      "core",
      "domain",
      "project",
      "execution",
      "interfaces",
      "registryLayer.ts",
      "workflows",
      "application",
      "reviewProjects.ts",
    ],
    "client.ts": ["projectOptions.ts", "sdk", "query.ts", "projectApi.ts"],
    "config.ts": ["sdk", "client.ts"],
    "demo.ts": ["configuration", "bootstrap.ts", "interfaces"],
    "index.ts": ["execution", "bootstrap.ts", "core", "interfaces", "demo.ts", "trackGuide.ts"],
    "plugin.ts": ["sdk", "pluginTests.ts"],
    "pluginTests.ts": ["domain", "engine", "registry", "sdk"],
    "projectApi.ts": ["core", "project", "interfaces", "projectOptions.ts", "sdk", "workflows"],
    "projectOptions.ts": ["execution", "sdk"],
    "query.ts": ["project", "core", "domain", "interfaces", "sdk", "projectOptions.ts"],
    "registryLayer.ts": [
      "configuration",
      "integrations",
      "core",
      "domain",
      "execution",
      "interfaces",
      "registry",
    ],
    "review.ts": ["review"],
    "reviewProjects.ts": [
      "client.ts",
      "core",
      "domain",
      "execution",
      "review",
      "project",
      "review.ts",
    ],
    "trackGuide.ts": ["core", "domain", "execution", "integrations", "interfaces", "project"],
    "write.ts": ["application", "interfaces", "project", "projectOptions.ts", "sdk"],
    application: [
      "application",
      "configuration",
      "core",
      "domain",
      "engine",
      "execution",
      "project",
      "projectOptions.ts",
      "transactions",
      "workflows",
      "writer",
    ],
    transactions: ["transactions", "core", "domain", "execution", "engine"],
    configuration: ["configuration", "core", "domain", "execution", "sdk"],
    sdk: ["sdk"],
    integrations: ["integrations", "core", "domain", "engine", "sdk", "registry"],
    interfaces: [
      "configuration",
      "interfaces",
      "core",
      "domain",
      "sdk",
      "project",
      "engine",
      "workflows",
      "execution",
    ],
    project: [
      "configuration",
      "project",
      "domain",
      "interfaces",
      "workflows",
      "core",
      "execution",
      "engine",
      "registry",
      "sdk",
      "projectOptions.ts",
      "registryLayer.ts",
    ],
    registry: ["registry", "domain", "sdk", "core", "execution"],
    workflows: [
      "configuration",
      "workflows",
      "domain",
      "execution",
      "core",
      "engine",
      "sdk",
      "integrations",
      "registry",
    ],
    writer: [
      "writer",
      "domain",
      "execution",
      "core",
      "engine",
      "transactions",
      "workflows",
      "project",
    ],
    core: ["core"],
    engine: ["engine", "core", "domain"],
    review: ["review", "core", "domain"],
    domain: ["core", "domain", "sdk"],
    execution: ["core", "domain", "sdk", "execution"],
  };
  for (const [file, imports] of graph) {
    const modules = allowed[file.split("/")[0]];
    if (file.endsWith(".ts")) expect(modules, file).toBeDefined();
    for (const target of imports) {
      expect(graph.has(target), `Unresolved import from ${file} to ${target}`).toBe(true);
      expect(modules, `${file} imports ${target}`).toContain(target.split("/")[0]);
    }
  }
});

it("limits lockfile writes to transaction and writer modules", () => {
  for (const [file, imports] of graph)
    if (imports.includes("execution/lockfile/service.ts"))
      expect(file).toMatch(/^(transactions|writer)\//);
});

it("has no cycles between source files", () => {
  const visited = new Set<string>();
  const stack = new Set<string>();
  function visit(file: string) {
    if (stack.has(file)) throw new Error([...stack, file].join(" -> "));
    if (visited.has(file)) return;
    stack.add(file);
    for (const target of graph.get(file) ?? []) visit(target);
    stack.delete(file);
    visited.add(file);
  }
  for (const file of graph.keys()) visit(file);
});

it("keeps project planning and writing free of terminal dependencies, including indirect imports", () => {
  for (const root of [...graph.keys()].filter((file) =>
    /^(workflows\/|application\/|transactions\/|engine\/|review\/|project\/|writer\/|integrations\/|registry\/|config\.|registryLayer\.|projectApi\.|client\.|query\.|plugin\.|write\.|review\.)/.test(
      file,
    ),
  )) {
    const seen = new Set<string>();
    function visit(file: string) {
      if (seen.has(file)) return;
      seen.add(file);
      expect(file, root).not.toMatch(/^interfaces\/(cli\/|prompt\/|terminal\.)/);
      if (root.startsWith("engine/") || root.startsWith("review/") || root === "review.ts")
        expect(file, root).not.toMatch(
          /^(sdk|execution|interfaces|project|integrations|registry|workflows)\//,
        );
      if (root.startsWith("project/") || ["projectApi.ts", "client.ts", "query.ts"].includes(root))
        expect(file, root).not.toMatch(
          /^(application\/|transactions\/|writer\/|write\.ts|execution\/(lockfile\/service\.|fileWriter\.|(journal|exec)\/))/,
        );
      for (const dependency of graph.get(file) ?? []) visit(dependency);
    }
    visit(root);
  }
});

it("keeps SDK declarations free of external dependencies", () => {
  for (const [file, imports] of external)
    if (file.startsWith("sdk/")) expect(imports, file).toEqual([]);
});

it("prevents package self-imports from bypassing the source graph", () => {
  for (const [file, imports] of external)
    for (const name of imports) expect(name, file).not.toMatch(/^regpick(?:\/|$)/);
});

it("keeps CLI argument decoding independent of prompts, renderers and project services", () => {
  for (const name of ["parser", "projectArgs", "options"]) {
    const file = "interfaces/cli/" + name + ".ts";
    const imports = graph.get(file);
    expect(imports).toBeDefined();
    for (const dependency of imports ?? [])
      expect(dependency, file).toMatch(
        /^(core\/|domain\/|interfaces\/cli\/(options|projectArgs)\.ts$)/,
      );
    for (const dependency of external.get(file) ?? [])
      expect(dependency, file).toMatch(/^node:(path|util)$/);
  }
  for (const name of ["help", "completion"]) {
    const imports = graph.get("interfaces/cli/" + name + ".ts");
    expect(imports).toContain("interfaces/cli/options.ts");
    expect(imports).not.toContain("interfaces/cli/parser.ts");
  }
});

it("keeps review validation and decisions independent of report formatting and CLI schemas", () => {
  for (const [file, imports] of graph) {
    if (!file.startsWith("review/")) continue;
    for (const target of imports) {
      expect(target, file).not.toBe("domain/models/results.ts");
      if (file !== "review/readinessMarkdown.ts")
        expect(target, file).not.toMatch(/^review\/(markdown|readinessMarkdown)\.ts$/);
    }
  }
});

it("keeps CLI exit decisions independent of rendering and runtime services", () => {
  const file = "interfaces/cli/outcome.ts";
  expect(external.get(file)).toEqual([]);
  for (const dependency of graph.get(file) ?? []) expect(dependency).toMatch(/^domain\/models\//);
});

it("keeps the conflict graph and installation planning behind project adapters", () => {
  for (const [file, imports] of graph) {
    if (imports.includes("engine/review.ts")) expect(file).toMatch(/^project\//);
    if (file === "interfaces/cli/add.ts" || file === "interfaces/cli/update.ts") {
      for (const target of imports)
        expect(target, file).not.toMatch(
          /^(engine\/|domain\/(addPlan|updateChanges|updatePlan)\.|project\/(installation|selection)\.|workflows\/(changes|documents)\.)/,
        );
    }
  }
});

it("routes writes through the application and one locked transaction session", () => {
  for (const [file, imports] of graph) {
    for (const target of imports) {
      if (target.startsWith("writer/") && !file.startsWith("writer/"))
        expect(file, target).toBe("application/apply.ts");
      if (target.startsWith("execution/exec/")) expect(file, target).toBe("application/apply.ts");
      if (target === "execution/projectLock.ts") expect(file).toBe("transactions/session.ts");
      if (target === "transactions/commit.ts") expect(file).toMatch(/^writer\//);
      if (file === "bootstrap.ts" || file.startsWith("interfaces/cli/") || file === "write.ts")
        expect(target, file).not.toMatch(
          /^(transactions\/|writer\/|execution\/(?:journal\/|exec\/|fileWriter\.|projectLock\.))/,
        );
    }
  }
});

it("keeps disk versions outside the planning model", () => {
  for (const file of graph.keys()) {
    if (/^(domain|engine|project)\//.test(file) && file.endsWith(".ts"))
      expect(readFileSync(path.join("src", file), "utf8"), file).not.toMatch(/\blockfileVersion\b/);
  }
});

it("keeps Effect runners at the CLI, SDK and plugin Promise boundaries", () => {
  const boundaries = new Set([
    "index.ts",
    "project/runtime.ts",
    "pluginTests.ts",
    "registry/source.ts",
  ]);
  for (const file of graph.keys()) {
    if (!file.endsWith(".ts") || boundaries.has(file)) continue;
    const source = readFileSync(path.join("src", file), "utf8");
    expect(source, file).not.toMatch(/\bEffect\.run(?:Promise|Sync|Fork|Callback)\w*\s*\(/);
  }
});
