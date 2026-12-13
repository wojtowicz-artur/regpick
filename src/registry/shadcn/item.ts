import type { RegistryItem } from "@/domain/models/registry.js";
import { isQualified, itemPattern } from "@/domain/namespaces.js";

export function qualified(name: string, scope?: string) {
  if (isQualified(name)) return name;
  if (scope && itemPattern.test(name)) return scope + "/" + name;
  throw new Error(
    "Specify a component name or @namespace/name. Direct or parameterized registry dependencies are unsupported.",
  );
}

// The publication check and the installer must interpret the same graph.
// Bare dependency names refer to @shadcn, even inside a custom namespace.
export function installableItem(item: RegistryItem) {
  const { name } = item;
  const unsupported = item.sourceMeta.unsupported;
  if (unsupported?.length)
    throw new Error(
      "Unsupported registry operations for " +
        name +
        ": " +
        unsupported.join(", ") +
        ". Regpick cannot apply the complete item. No files written.",
    );
  if (
    ![
      "registry:ui",
      "registry:component",
      "registry:lib",
      "registry:hook",
      "registry:block",
      "registry:page",
      "registry:file",
      "registry:item",
    ].includes(item.type)
  )
    throw new Error("Unsupported shadcn item type " + item.type + " in " + name + ".");
  try {
    return {
      ...item,
      registryDependencies: (item.registryDependencies ?? []).map((dep) =>
        qualified(dep, "@shadcn"),
      ),
    };
  } catch (error) {
    throw new Error(
      "Cannot plan " + name + ". " + (error instanceof Error ? error.message : "Check its files."),
    );
  }
}
