import { Effect } from "effect";
import type { Registry, RegistryItem } from "@/domain/models/registry.js";
import { componentsSource, isQualified, itemPattern, namespaceOf } from "@/domain/namespaces.js";
import { externalDependencies } from "@/domain/external.js";
import { declarations } from "./cssVars.js";
import { checked, invalid } from "./errors.js";
import type { RegistryError, NetworkError } from "@/core/errors.js";
import type { ManifestRequest, RegistryContext } from "@/registry/port.js";
import { object, projectSettings, readDocument } from "./config.js";
import { transformFiles } from "./transform.js";
import { installableItem, normalizeShadcnItem, qualified } from "./item.js";

const decode = Effect.fnUntraced(function* (raw: unknown, name: string) {
  if (!object(raw) || raw.name !== name.split("/")[1] || typeof raw.type !== "string")
    return yield* invalid("Expected an item named " + name + " with a registry type.");
  return yield* normalizeShadcnItem(raw, name).pipe(
    Effect.mapError(() =>
      invalid("Invalid shadcn item " + name + ". Check file and dependency fields."),
    ),
  );
});

export const loadNamespacedRegistry = Effect.fnUntraced(function* (
  ctx: RegistryContext,
  source: string,
  request: ManifestRequest = {},
): Effect.fn.Return<Registry, RegistryError> {
  const scope = namespaceOf(source);
  const settings = yield* projectSettings(ctx);
  const fetchItem = Effect.fnUntraced(function* (namespace: string, name: string) {
    if (request.candidate?.registry === namespace) {
      const replacement = request.candidate.items.get(name);
      if (!replacement)
        return yield* invalid("Missing " + namespace + "/" + name + " in the registry candidate.");
      return replacement;
    }
    const url = yield* checked(() => settings.location(namespace, name));
    const read: Effect.Effect<unknown, RegistryError | NetworkError> = /^https?:/i.test(url)
      ? ctx.http.getJson(url)
      : readDocument(ctx, url);
    return yield* read.pipe(
      Effect.mapError((error) =>
        invalid("Cannot read " + namespace + "/" + name + ". " + error.message),
      ),
    );
  });

  const roots = yield* checked(
    () => new Set((request.names ?? []).map((name) => qualified(name, scope))),
  );
  if (isQualified(source)) roots.add(source);
  if (!roots.size) {
    if (!scope) return yield* invalid("Expected a registry namespace or component name.");
    const index = yield* fetchItem(scope, "registry");
    const entries = Array.isArray(index) ? index : object(index) && index.items;
    if (!Array.isArray(entries))
      return yield* invalid("Expected a built registry.json index for " + scope + ".");
    const list: RegistryItem[] = [];
    for (const entry of entries) {
      if (!object(entry) || typeof entry.name !== "string" || !itemPattern.test(entry.name))
        return yield* invalid("Invalid index entry in " + scope);
      const name = qualified(entry.name, scope);
      if (roots.has(name)) return yield* invalid("Duplicate registry item: " + name);
      roots.add(name);
      if (request.indexOnly) list.push(yield* decode(entry, name));
    }
    if (request.indexOnly) return { source, items: list };
  }
  const layout = request.indexOnly ? undefined : yield* settings.layout();
  const items = new Map<string, RegistryItem>();
  const pending = new Set(roots);
  // A bounded queue terminates even on cyclic graphs. The shared graph
  // resolver reports cycles with the complete chain of qualified names.
  while (pending.size) {
    if (pending.size + items.size > 2000)
      return yield* invalid("Registry graph exceeds 2000 items.");
    const batch = [...pending].slice(0, 8);
    const results = yield* Effect.forEach(
      batch,
      Effect.fnUntraced(function* (name: string) {
        const [namespace, itemName] = name.split("/");
        const raw = yield* fetchItem(namespace, itemName);
        const item = yield* decode(raw, name);
        if (!layout) return item;
        return yield* checked(() => {
          const { cssVars, ...ready } = installableItem(item);
          if (!cssVars) return ready;
          const path = settings.cssPath(!!cssVars.theme);
          return {
            ...ready,
            cssVariables: declarations(cssVars).map((variable) => ({ path, ...variable })),
          };
        });
      }),
      { concurrency: 8 },
    );
    for (const item of results) {
      pending.delete(item.name);
      items.set(item.name, item);
      if (!layout) continue;
      for (const dep of item.registryDependencies)
        if (!items.has(dep) && !request.retained?.has(dep)) pending.add(dep);
    }
  }
  const resolved = [...items.values()];
  return yield* checked(() => ({
    source: request.indexOnly ? source : componentsSource,
    ...(request.candidate && {
      externalDependencies: externalDependencies(request.candidate, resolved, request.retained),
    }),
    items: layout
      ? transformFiles(resolved, layout, (name) => request.previous?.(name)?.shadcnImports)
      : resolved,
    roots: [...roots],
  }));
});
