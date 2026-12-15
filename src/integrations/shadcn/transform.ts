import path from "node:path";
import { itemPattern, shadcnVariants, type ShadcnImports } from "@/domain/namespaces.js";
import { moduleSpecifiers, rewriteSpecifiers } from "@/domain/moduleSpecifiers.js";
import type { RegistryFile, RegistryItem } from "@/domain/models/registry.js";
import { safeRelative, type ShadcnLayout } from "./config.js";

const groups = {
  "registry:ui": "ui",
  "registry:component": "components",
  "registry:lib": "lib",
  "registry:hook": "hooks",
} as const;

function resolveTarget(file: RegistryFile, layout: ShadcnLayout) {
  const type = file.type ?? "registry:file";
  if (!Object.hasOwn(groups, type) && type !== "registry:page" && type !== "registry:file")
    throw new Error("Unsupported shadcn file type " + type + ".");
  const value = file.target;
  if (value) {
    if (!safeRelative(value)) throw new Error("Invalid shadcn target path.");
    for (const key of Object.values(groups)) {
      if (value.startsWith("@" + key + "/"))
        return path.posix.join(layout.directory(key), value.slice(key.length + 2));
    }
    if (value.startsWith("@") || value.startsWith("~") || /[{}]/.test(value))
      throw new Error("Unsupported shadcn target placeholder.");
    // Explicit targets in the shadcn format are relative to the source root.
    if (value.startsWith("src/") || !layout.src) return value;
    return path.posix.join("src", value);
  }
  if (!Object.hasOwn(groups, type)) throw new Error("Set a target for " + type + ".");
  const group = groups[type as keyof typeof groups];
  return path.posix.join(layout.directory(group), path.posix.basename(file.path!));
}

export function rewriteImport(
  specifier: string,
  { aliases }: ShadcnLayout,
  aliasCn: boolean,
  shorthand: (name: string) => "ui" | "components",
) {
  const value = specifier.replace(/^#registry(?=\/|$)/, "@/registry").replace(/^#\//, "@/");
  if (
    (aliasCn && value === "cn") ||
    value === "@/lib/utils" ||
    /^@\/registry\/[^/]+\/lib\/utils$/.test(value)
  )
    return aliases.utils;
  if (/^@\/registry(?:\/[^/]+)?$/.test(value)) return aliases.components;
  const registry = value.match(/^@\/registry\/[^/]+\/(?:blocks\/[^/]+\/)?(.+)$/);
  let name = registry?.[1] ?? (value.startsWith("@/") ? value.slice(2) : undefined);
  if (!name) return specifier;
  if (name === "components/ui" || name.startsWith("components/ui/"))
    name = name.slice("components/".length);
  for (const key of Object.values(groups)) {
    if (name === key || name.startsWith(key + "/")) return aliases[key] + name.slice(key.length);
  }
  if (registry && itemPattern.test(name)) return aliases[shorthand(name)] + "/" + name;
  if (registry) throw new Error("Unsupported registry import " + value + ".");
  return specifier;
}

export function prepareFile(file: RegistryFile, layout: ShadcnLayout) {
  if (!file.path || !safeRelative(file.path) || typeof file.content !== "string" || file.url)
    throw new Error(
      "Expected an inline file with path and content. Use a built registry item, not the registry index.",
    );
  const target = resolveTarget(file, layout);
  if (
    /^(?:\.env(?:\..*)?|\.npmrc|package\.json|components\.json)$/i.test(path.posix.basename(target))
  )
    throw new Error("Unsupported shadcn configuration target " + target + ".");
  return { ...file, target, content: file.content };
}

export function shorthandGroup(name: string, layout: ShadcnLayout, targets: ReadonlySet<string>) {
  const prefix = layout.directory("ui") + "/" + name;
  const sibling =
    layout.aliases.ui === layout.aliases.components + "/ui" &&
    [".tsx", ".ts", ".jsx", ".js"].some((extension) => targets.has(prefix + extension));
  return sibling ? "ui" : "components";
}

function withinItem<T>(item: RegistryItem, action: () => T) {
  try {
    return action();
  } catch (error) {
    throw new Error(
      "Cannot plan " +
        item.name +
        ". " +
        (error instanceof Error ? error.message : "Check its files."),
    );
  }
}

// Resolve the complete set of targets before transforming any import. Otherwise
// imports can depend on the order in which the requests happened to finish.
export function transformFiles(
  items: RegistryItem[],
  layout: ShadcnLayout,
  importsFor?: (name: string) => ShadcnImports | undefined,
) {
  const planned = items.map((item) =>
    withinItem(item, () => ({
      ...item,
      files: item.files.map((file) => prepareFile(file, layout)),
    })),
  );
  const targets = new Set(planned.flatMap((item) => item.files.map((file) => file.target)));
  return planned.map((item) =>
    withinItem(item, () => {
      const saved = importsFor?.(item.name);
      const chosen = new Map<string, "ui" | "components">();
      const shorthand = (name: string) => {
        // Preserve the choice on selective updates. A later installation
        // or a different selection must not silently change the import.
        const current = saved && Object.hasOwn(saved, name) ? saved[name] : undefined;
        const key = current ?? shorthandGroup(name, layout, targets);
        chosen.set(name, key);
        return key;
      };
      const builtIn = item.name.startsWith("@shadcn/");
      const declaredCn =
        builtIn && item.dependencies?.some((spec) => spec === "cn" || spec.startsWith("cn@"));
      const files = item.files.map((file) => {
        const { target } = file;
        if (!/\.[cm]?[jt]sx?$/i.test(target)) return file;
        const directive = !layout.rsc
          ? file.content.match(/^(['"])use client\1;?[ \t]*(?:\r?\n\s*|$)/)?.[0]
          : undefined;
        const source = file.content.slice(directive?.length ?? 0);
        const imports = moduleSpecifiers(source, target);
        const render = (aliasCn: boolean) =>
          rewriteSpecifiers(source, imports, (value) =>
            rewriteImport(value, layout, aliasCn, shorthand),
          );
        const content = render(builtIn && !declaredCn);
        // Generate the old form from registry syntax, never by replacing
        // strings in the installed file or reversing an alias.
        const legacy =
          declaredCn && imports.some(({ value }) => value === "cn") ? render(true) : undefined;
        return {
          ...file,
          content,
          [shadcnVariants]: { builtIn, legacy, directive, resolveAlias: layout.resolveAlias },
        };
      });
      const sourceMeta = {
        ...item.sourceMeta,
        ...(chosen.size && { shadcnImports: Object.fromEntries(chosen) }),
        ...(layout.inheritedHash && { inheritedHash: layout.inheritedHash }),
      };
      return { ...item, files, sourceMeta };
    }),
  );
}
