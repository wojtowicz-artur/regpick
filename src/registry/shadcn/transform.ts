import path from "node:path";
import { rewriteSpecifiers } from "@/domain/moduleSpecifiers.js";
import type { RegistryFile } from "@/domain/models/registry.js";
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

function rewrite(value: string, { aliases }: ShadcnLayout) {
  if (value === "cn" || value === "@/lib/utils" || /^@\/registry\/[^/]+\/lib\/utils$/.test(value))
    return aliases.utils;
  const registry = value.match(/^@\/registry\/[^/]+\/(?:blocks\/[^/]+\/)?(.+)$/);
  let name = registry?.[1] ?? (value.startsWith("@/") ? value.slice(2) : undefined);
  if (!name) return value;
  if (name.startsWith("components/ui/")) name = name.slice("components/".length);
  for (const key of Object.values(groups)) {
    if (name.startsWith(key + "/")) return aliases[key] + name.slice(key.length);
  }
  if (registry && !name.includes("/")) return aliases.ui + "/" + name;
  if (registry) throw new Error("Unsupported registry import " + value + ".");
  return value;
}

export function transformFile(file: RegistryFile, layout: ShadcnLayout) {
  if (!file.path || !safeRelative(file.path) || typeof file.content !== "string" || file.url)
    throw new Error(
      "Expected an inline file with path and content. Use a built registry item, not the registry index.",
    );
  const target = resolveTarget(file, layout);
  if (
    /^(?:\.env(?:\..*)?|\.npmrc|package\.json|components\.json)$/i.test(path.posix.basename(target))
  )
    throw new Error("Unsupported shadcn configuration target " + target + ".");
  let content = file.content;
  if (/\.[cm]?[jt]sx?$/i.test(target)) {
    if (!layout.rsc) content = content.replace(/^(['"])use client\1;?[ \t]*(?:\r?\n\s*|$)/, "");
    content = rewriteSpecifiers(content, target, (value) => rewrite(value, layout));
  }
  return { ...file, target, content };
}
