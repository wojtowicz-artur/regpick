import { computeHash } from "@/core/hash.js";
import type { RegistryItem } from "./models/registry.js";
import type { ExternalDependency } from "./models/preview.js";
import { namespaceOf } from "./namespaces.js";

// Scope the public comparison keys to a single candidate. A short label in the
// shared report can be matched to the full qualified name on the local CLI.
export function externalId(candidateId: string, name: string) {
  return computeHash(JSON.stringify(["regpick.external.id.v1", candidateId, name]));
}

// Hash normalized install inputs, before aliases, RSC or project plugins are
// applied. Registry metadata, transport and local edits do not describe the
// release. Keep file contents byte-sensitive even for unversioned items.
function revision(id: string, item: RegistryItem) {
  const files = item.files.map(({ path, target, type, content }) =>
    JSON.stringify([
      path,
      target || null,
      type,
      content === undefined ? null : computeHash(content),
    ]),
  );
  return computeHash(
    JSON.stringify([
      "regpick.external.revision.v1",
      id,
      item.type,
      item.version ?? null,
      [...(item.dependencies ?? [])].sort(),
      [...(item.devDependencies ?? [])].sort(),
      [...(item.registryDependencies ?? [])].sort(),
      files.sort(),
      ...(item.cssVariables?.length
        ? [item.cssVariables.map(({ selector, name, value }) => [selector, name, value])]
        : []),
    ]),
  );
}

export function externalDependencies(
  candidate: { id: string; registry: string },
  items: readonly RegistryItem[],
  retained?: ReadonlySet<string>,
): ExternalDependency[] {
  const results = new Map<string, ExternalDependency>();
  const outside = (name: string) => namespaceOf(name) !== candidate.registry;
  for (const item of items) {
    const { name } = item;
    if (outside(name)) {
      const id = externalId(candidate.id, name);
      results.set(name, {
        name,
        id,
        status: "resolved",
        version: item.version ?? null,
        revision: revision(id, item),
      });
    }
    // A qualified --exclude can keep a previously installed dependency.
    // Report only boundaries actually reached from the selected roots.
    if (retained?.size) {
      for (const dep of item.registryDependencies ?? []) {
        if (outside(dep) && retained.has(dep) && !results.has(dep))
          results.set(dep, { name: dep, id: externalId(candidate.id, dep), status: "retained" });
      }
    }
  }
  return [...results.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
