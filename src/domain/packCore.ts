import { isBuiltin } from "node:module";
import path from "node:path";
import type { RegistryItem } from "@/domain/models/registry.js";
import { moduleSpecifiers } from "./moduleSpecifiers.js";

export function extractDependencies(content: string, file = "component.tsx"): string[] {
  const dependencies = new Set<string>();
  for (const { value: specifier } of moduleSpecifiers(content, file)) {
    if (
      !specifier ||
      isBuiltin(specifier) ||
      /^(?:[./~#]|@[/\\]|[a-zA-Z][\w+.-]*:)/.test(specifier)
    )
      continue;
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
    dependencies: extractDependencies(file.content, file.path),
    devDependencies: [],
    registryDependencies: [],
    files: [{ path: relativePath, type: "registry:component" }],
  };
}
