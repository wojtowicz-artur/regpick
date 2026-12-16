import { Schema as S } from "effect";
import { computeHash } from "../core/hash.js";
import { registryIdentity } from "../domain/namespaces.js";
import { origin, type PluginUse } from "../domain/models/preview.js";
import { sha256 } from "../domain/models/resultFields.js";
import { revisionIndex } from "./revisions.js";
import { compared } from "./artifacts.js";
import { readUpdate, type UpdateEvidence } from "./summary.js";

const decodeOrigins = S.decodeUnknownOption(S.Array(origin));
const key = (source: string, name: string) => JSON.stringify([source, name]);

function pluginCoverage({ plan, summary }: UpdateEvidence) {
  if (!plan || !compared(summary.outcome)) return undefined;
  const { provenance, scope, components } = plan;
  if (!provenance?.length || provenance.length !== scope?.components) return undefined;
  const registries = new Set<string>();
  const seen = new Set<string>();
  const changed = new Set(components.map((c) => key(c.source, c.name)));
  if (changed.size !== components.length) return undefined;
  const identities = new Map<string, PluginUse>();
  for (const origin of provenance) {
    const id = key(origin.source, origin.component);
    if (seen.has(id) || changed.delete(id) !== origin.changed) return undefined;
    seen.add(id);
    registries.add(registryIdentity(origin.source, origin.component));
    for (const plugin of origin.plugins) {
      const previous = identities.get(plugin.name);
      if (
        previous &&
        (previous.type !== plugin.type ||
          previous.apiVersion !== plugin.apiVersion ||
          previous.version !== plugin.version)
      )
        return undefined;
      identities.set(plugin.name, plugin);
    }
  }
  if (changed.size || registries.size !== scope.registries) return undefined;
  return { provenance, identities };
}

/** Local detail only. Decode the returned projection to strip undeclared fields. */
export function reviewProvenance(input: unknown) {
  const coverage = pluginCoverage(readUpdate(input));
  if (!coverage) return undefined;
  const decoded = decodeOrigins(coverage.provenance);
  return decoded._tag === "Some" ? decoded.value : undefined;
}

export const provenanceSummary = S.Struct({
  version: S.Literal(1),
  plugins: S.Array(S.Struct({ id: sha256, revision: sha256 })),
});
export type ProvenanceSummary = {
  readonly version: 1;
  readonly plugins: readonly { readonly id: string; readonly revision: string }[];
};

export const pluginId = (name: string) => computeHash(JSON.stringify(["regpick.plugin.v1", name]));

/** Compare equality without exporting private component names or plugin metadata. */
export function summarizeProvenance(input: unknown): ProvenanceSummary | undefined {
  return provenanceFrom(readUpdate(input));
}

// Each distinct plugin version needs one digest even when it transformed
// many files. Never copy a path or a plugin name into a shared artifact.
export function provenanceFrom(evidence: UpdateEvidence): ProvenanceSummary | undefined {
  const coverage = pluginCoverage(evidence);
  if (!coverage) return undefined;
  const plugins = [...coverage.identities.values()].map(({ type, name, apiVersion, version }) => {
    const id = pluginId(name);
    return { id, revision: computeHash(JSON.stringify([id, type, apiVersion, version])) };
  });
  plugins.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: 1, plugins };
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
