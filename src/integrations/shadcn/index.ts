import { materializeVariant } from "./variants.js";
import { componentsSource, namespaceOf } from "@/domain/namespaces.js";
import type { RegistryIntegration } from "@/registry/port.js";

// Interpreting a components.json graph is separate from loading an HTTP URL.
export const shadcnIntegration: RegistryIntegration = {
  name: "shadcn",
  materialize: materializeVariant,
  matches: (source) => source === componentsSource || !!namespaceOf(source),
  async load(context, source, request) {
    return (await import("./loader.js")).loadNamespacedRegistry(context, source, request);
  },
};
