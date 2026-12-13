import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Include type-only imports. A type cycle used to couple the public plugin API
// to the schema that validates those plugins.
function sourceGraph() {
  const edges = new Map<string, string[]>();
  for (const name of readdirSync("src", { recursive: true, encoding: "utf8" })) {
    const file = name.split(path.sep).join("/");
    if (file.includes("__tests__/")) continue;
    if (file.endsWith(".json")) edges.set(file, []);
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(path.join("src", file), "utf8");
    const imports = ts.preProcessFile(source, true, true).importedFiles;
    const local = imports.flatMap(({ fileName }) => {
      if (!fileName.startsWith("@/") && !fileName.startsWith(".")) return [];
      const target = fileName.startsWith("@/")
        ? fileName.slice(2)
        : path.posix.join(path.posix.dirname(file), fileName);
      return [target.replace(/\.js$/, ".ts")];
    });
    edges.set(file, local);
  }
  return edges;
}

const graph = sourceGraph();

it("keeps the SDK independent and the domain free of adapters", () => {
  const allowed: Record<string, string[]> = {
    sdk: ["sdk"],
    core: ["core"],
    domain: ["core", "domain", "sdk"],
    execution: ["core", "domain", "sdk", "execution"],
  };
  for (const [file, imports] of graph) {
    const modules = allowed[file.split("/")[0]];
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
