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

it("keeps resource planning independent of filesystem, network and process adapters", () => {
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
  for (const file of graph.keys()) if (file.startsWith("engine/")) visit(file);
});

it("keeps the SDK independent and the domain free of adapters", () => {
  const allowed: Record<string, string[]> = {
    sdk: ["sdk"],
    plugins: ["sdk", "plugins"],
    integrations: ["integrations", "core", "domain", "engine", "sdk", "registry"],
    interfaces: [
      "interfaces",
      "core",
      "domain",
      "sdk",
      "project",
      "engine",
      "workflows",
      "writer",
      "execution",
    ],
    project: [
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
      "workflows",
      "domain",
      "execution",
      "core",
      "interfaces",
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
      "interfaces",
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
    if (file.includes("/")) expect(modules, file).toBeDefined();
    for (const target of imports) {
      expect(graph.has(target), `Unresolved import from ${file} to ${target}`).toBe(true);
      if (modules) expect(modules, `${file} imports ${target}`).toContain(target.split("/")[0]);
    }
  }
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
    /^(engine\/|project\/|writer\/|integrations\/|registry\/|config\.|registryLayer\.|projectApi\.|client\.|query\.|plugin\.|write\.|review\.)/.test(
      file,
    ),
  )) {
    const seen = new Set<string>();
    function visit(file: string) {
      if (seen.has(file)) return;
      seen.add(file);
      expect(file, root).not.toMatch(/^interfaces\/(cli\/|prompt\/|terminal\.)/);
      if (root.startsWith("engine/") || root === "review.ts")
        expect(file, root).not.toMatch(
          /^(sdk|execution|interfaces|project|integrations|registry|workflows)\//,
        );
      if (root.startsWith("project/") || ["projectApi.ts", "client.ts", "query.ts"].includes(root))
        expect(file, root).not.toMatch(
          /^(writer\/|write\.ts|execution\/(fileWriter\.|(journal|exec)\/)|workflows\/commit\.ts)/,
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
