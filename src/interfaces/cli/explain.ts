import { computeHash } from "@/core/hash.js";
import type { PluginUse, PreviewResult } from "@/domain/models/preview.js";
import { componentsSource, namespaceOf } from "@/domain/namespaces.js";
import { countLabel, terminalLabel } from "../terminal.js";

type Origins = NonNullable<Extract<PreviewResult, { command: "update" }>["provenance"]>;

// Registry locators may contain credentials, query strings or private paths.
export function registryLabel(source: string, component: string) {
  if (source === componentsSource) return namespaceOf(component) ?? "shadcn";
  return "registry " + computeHash(source).slice(0, 12);
}

function describePlugin(plugin: PluginUse) {
  const label = `${plugin.type} ${plugin.name}@${plugin.version} (API v${plugin.apiVersion})`;
  switch (plugin.type) {
    case "source":
      return label;
    case "file-transform":
      return label + " → " + plugin.path + (plugin.changed ? " (transformed)" : " (no change)");
    case "resource": {
      const t = plugin.target;
      const member = t.kind === "json-property" ? t.pointer : t.selector + " " + t.name;
      return label + " → " + t.path + " " + member;
    }
  }
}

export function explainOrigins(origins: Origins) {
  const pending = origins.filter((o) => o.changed).length;
  const plugins = new Set(origins.flatMap((o) => o.plugins.map((p) => p.name)));
  const lines = [
    `Checked ${countLabel(origins.length, "component")} · ${pending} pending · ${countLabel(plugins.size, "plugin")}`,
  ];
  for (const { component, version, adapter, source, changed, plugins } of origins) {
    const name = version ? component + "@" + version : component;
    const registry = registryLabel(source, component);
    lines.push(
      terminalLabel(`  ${changed ? "pending" : "current"}  ${name}  [${adapter}, ${registry}]`),
    );
    for (const plugin of plugins) lines.push("    " + terminalLabel(describePlugin(plugin)));
  }
  return lines.join("\n");
}
