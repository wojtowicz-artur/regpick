import { Schema as S } from "effect";
import { computeHash } from "../core/hash.js";
import { registryIdentity } from "../domain/namespaces.js";
import { update } from "../domain/models/results.js";
import { revisionIndex } from "./revisions.js";
import { compared, summarizeUpdate } from "./summary.js";

const decode = S.decodeUnknownOption(update);
const key = (source: string, name: string) => JSON.stringify([source, name]);

/** Local detail only. A preview from an older client has unknown coverage. */
export function reviewProvenance(input: unknown) {
  if (!compared(summarizeUpdate(input).outcome)) return undefined;
  const decoded = decode(input);
  if (decoded._tag === "None") return undefined;
  const { provenance, scope, components } = decoded.value;
  if (!provenance?.length || provenance.length !== scope?.components) return undefined;
  const registries = new Set<string>();
  const seen = new Set<string>();
  const changed = new Set(components.map((c) => key(c.source, c.name)));
  if (changed.size !== components.length) return undefined;
  const identities = new Map<string, string>();
  for (const origin of provenance) {
    const id = key(origin.source, origin.component);
    if (seen.has(id) || changed.delete(id) !== origin.changed) return undefined;
    seen.add(id);
    registries.add(registryIdentity(origin.source, origin.component));
    for (const plugin of origin.plugins) {
      const identity = JSON.stringify([plugin.type, plugin.apiVersion, plugin.version]);
      if (identities.has(plugin.name) && identities.get(plugin.name) !== identity) return undefined;
      identities.set(plugin.name, identity);
    }
  }
  return changed.size || registries.size !== scope.registries ? undefined : provenance;
}

const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
export const provenanceSummary = S.Struct({
  version: S.Literal(1),
  plugins: S.Array(S.Struct({ id: hash, revision: hash })),
});
export type ProvenanceSummary = {
  readonly version: 1;
  readonly plugins: readonly { readonly id: string; readonly revision: string }[];
};

export const pluginId = (name: string) => computeHash(JSON.stringify(["regpick.plugin.v1", name]));

/** Compare equality without exporting private component names or plugin metadata. */
export function summarizeProvenance(input: unknown): ProvenanceSummary | undefined {
  const origins = reviewProvenance(input);
  if (!origins) return undefined;
  const plugins = new Map<string, string>();
  for (const { plugins: uses } of origins) {
    for (const { type, name, apiVersion, version } of uses) {
      const id = pluginId(name);
      plugins.set(id, computeHash(JSON.stringify([id, type, apiVersion, version])));
    }
  }
  return {
    version: 1,
    plugins: [...plugins.keys()].sort().map((id) => ({ id, revision: plugins.get(id)! })),
  };
}

const valid = S.is(provenanceSummary);
/** Compare only plugins used by multiple projects. Missing reports are never a match. */
export function comparePluginVersions(reports: readonly unknown[]) {
  const { add, different } = revisionIndex();
  const incomplete: number[] = [];
  for (const [index, report] of reports.entries()) {
    if (!valid(report) || new Set(report.plugins.map((p) => p.id)).size !== report.plugins.length) {
      incomplete.push(index);
      continue;
    }
    for (const { id, revision } of report.plugins) add(id, revision);
  }
  return {
    ok: reports.length > 0 && !incomplete.length && !different.size,
    incomplete,
    differentPluginIds: [...different].sort(),
  };
}
