import { Effect } from "effect";
import type { Registry, RegistryItem } from "@/domain/models/registry.js";
import { componentsSource, isQualified, itemPattern, namespaceOf } from "@/domain/namespaces.js";
import { externalDependencies } from "@/domain/external.js";
import { declarations } from "./cssVars.js";
import type { AdapterContext } from "@/sdk/RegistryAdapter.js";
import type { ManifestRequest } from "@/registry/port.js";
import { object, projectSettings, readDocument } from "./config.js";
import { transformFiles } from "./transform.js";
import { installableItem, normalizeShadcnItem, qualified } from "./item.js";

async function decode(raw: unknown, name: string) {
  if (!object(raw) || raw.name !== name.split("/")[1] || typeof raw.type !== "string")
    throw new Error("Expected an item named " + name + " with a registry type.");
  try {
    return await Effect.runPromise(normalizeShadcnItem(raw, name));
  } catch {
    throw new Error("Invalid shadcn item " + name + ". Check file and dependency fields.");
  }
}

export async function loadNamespacedRegistry(
  ctx: AdapterContext,
  source: string,
  request: ManifestRequest = {},
): Promise<Registry> {
  const scope = namespaceOf(source);
  const settings = await projectSettings(ctx);
  async function fetchItem(namespace: string, name: string) {
    if (request.candidate?.registry === namespace) {
      const replacement = request.candidate.items.get(name);
      if (!replacement)
        throw new Error("Missing " + namespace + "/" + name + " in the registry candidate.");
      return replacement;
    }
    const url = settings.location(namespace, name);
    try {
      return /^https?:/i.test(url) ? await ctx.http.getJson(url) : await readDocument(ctx, url);
    } catch (error) {
      throw new Error(
        "Cannot read " +
          namespace +
          "/" +
          name +
          ". " +
          (error instanceof Error ? error.message : "Check the registry."),
      );
    }
  }

  const roots = new Set((request.names ?? []).map((name) => qualified(name, scope)));
  if (isQualified(source)) roots.add(source);
  if (!roots.size) {
    if (!scope) throw new Error("Expected a registry namespace or component name.");
    const index = await fetchItem(scope, "registry");
    const entries = Array.isArray(index) ? index : object(index) && index.items;
    if (!Array.isArray(entries))
      throw new Error("Expected a built registry.json index for " + scope + ".");
    const list: RegistryItem[] = [];
    for (const entry of entries) {
      if (!object(entry) || typeof entry.name !== "string" || !itemPattern.test(entry.name))
        throw new Error("Invalid index entry in " + scope);
      const name = qualified(entry.name, scope);
      if (roots.has(name)) throw new Error("Duplicate registry item: " + name);
      roots.add(name);
      if (request.indexOnly) list.push(await decode(entry, name));
    }
    if (request.indexOnly) return { source, items: list };
  }
  const layout = request.indexOnly ? undefined : await settings.layout();
  const items = new Map<string, RegistryItem>();
  const pending = new Set(roots);
  // A bounded queue terminates even on cyclic graphs. The shared graph
  // resolver reports cycles with the complete chain of qualified names.
  while (pending.size) {
    if (pending.size + items.size > 2000) throw new Error("Registry graph exceeds 2000 items.");
    const batch = [...pending].slice(0, 8);
    const results = await Promise.all(
      batch.map(async (name) => {
        const [namespace, itemName] = name.split("/");
        const raw = await fetchItem(namespace, itemName);
        const item = await decode(raw, name);
        if (!layout) return item;
        const { cssVars, ...ready } = installableItem(item);
        if (!cssVars) return ready;
        const path = settings.cssPath(!!cssVars.theme);
        return {
          ...ready,
          cssVariables: declarations(cssVars).map((variable) => ({ path, ...variable })),
        };
      }),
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
  return {
    source: request.indexOnly ? source : componentsSource,
    ...(request.candidate && {
      externalDependencies: externalDependencies(request.candidate, resolved, request.retained),
    }),
    items: layout
      ? transformFiles(resolved, layout, (name) => request.previous?.(name)?.shadcnImports)
      : resolved,
    roots: [...roots],
  };
}
