import { isBuiltin } from "node:module";
import path from "node:path";
import type { RegistryItem } from "@/domain/models/registry.js";
import { isCodeImport, moduleCandidates, relativeModule } from "./localImports.js";
import { moduleSpecifiers } from "./moduleSpecifiers.js";

export function extractDependencies(content: string, file = "component.tsx"): string[] {
  return externalPackages(moduleSpecifiers(content, file));
}

function externalPackages(imports: ReturnType<typeof moduleSpecifiers>) {
  const dependencies = new Set<string>();
  for (const { value: specifier } of imports) {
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

export function buildRegistryItemFromFile(
  file: {
    path: string;
    content: string;
    manifestDir: string;
  },
  siblings: ReadonlyMap<string, string>,
): Omit<RegistryItem, "sourceMeta"> {
  const relativePath = path.relative(file.manifestDir, file.path).replace(/\\/g, "/");
  const name = path.basename(file.path, path.extname(file.path));
  const imports = moduleSpecifiers(file.content, file.path);
  const local = new Set<string>();
  for (const { value } of imports) {
    const target = relativeModule(path.basename(file.path), value);
    if (!target) continue;
    const providers = moduleCandidates(target).flatMap(
      (candidate) => siblings.get(candidate) ?? [],
    );
    if (!providers.length && !isCodeImport(target)) continue;
    if (providers.length !== 1)
      throw new Error(
        providers.length
          ? "Ambiguous local import " + value
          : "No packed file provides " + value + ". Include its source in the packed directory.",
      );
    if (providers[0] !== name) local.add(providers[0]);
  }
  return {
    name,
    title: name,
    description: "Packed component",
    type: "registry:component",
    dependencies: externalPackages(imports),
    devDependencies: [],
    registryDependencies: [...local],
    files: [{ path: relativePath, type: "registry:component" }],
  };
}
