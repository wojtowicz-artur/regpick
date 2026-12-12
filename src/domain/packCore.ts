import { isBuiltin } from "node:module";
import path from "node:path";
import type { RegistryItem } from "@/domain/models/registry.js";

export function extractDependencies(content: string): string[] {
  // Best effort for TS/TSX imports, re-exports, and literal import()/require() calls.
  const imports =
    /(?:\b(?:import|export)\s+(?:[\w$*,\s{}]+\s+from\s*)?|\b(?:import|require)\s*\(\s*)["']([^"'\r\n]+)["']/g;
  const dependencies = new Set<string>();
  for (const [, specifier] of content.matchAll(imports)) {
    if (isBuiltin(specifier) || /^(?:[./~#]|@[/\\]|[a-zA-Z][\w+.-]*:)/.test(specifier)) continue;
    const [scope, name] = specifier.split("/");
    dependencies.add(scope.startsWith("@") && name ? `${scope}/${name}` : scope);
  }
  return [...dependencies];
}

export function buildRegistryItemFromFile(file: {
  path: string;
  content: string;
  manifestDir: string;
}): Omit<RegistryItem, "sourceMeta"> {
  const relativePath = path.relative(file.manifestDir, file.path).replace(/\\/g, "/");
  const name = path.basename(file.path, path.extname(file.path));
  return {
    name,
    title: name,
    description: "Packed component",
    type: "registry:component",
    dependencies: extractDependencies(file.content),
    devDependencies: [],
    registryDependencies: [],
    files: [{ path: relativePath, type: "registry:component" }],
  };
}
