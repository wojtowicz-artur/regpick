import { Effect } from "effect";
import { invalid } from "./errors.js";
import { materializeVariant } from "./variants.js";
import { componentsSource, namespaceOf } from "@/domain/namespaces.js";
import type { RegistryIntegration } from "@/registry/port.js";

// Interpreting a components.json graph is separate from loading an HTTP URL.
export const shadcnIntegration: RegistryIntegration = {
  name: "shadcn",
  materialize: materializeVariant,
  matches: (source) => source === componentsSource || !!namespaceOf(source),
  load: Effect.fnUntraced(function* (context, source, request) {
    const { loadNamespacedRegistry } = yield* Effect.tryPromise({
      try: () => import("./loader.js"),
      catch: () => invalid("Cannot load the shadcn integration."),
    });
    return yield* loadNamespacedRegistry(context, source, request);
  }),
};
