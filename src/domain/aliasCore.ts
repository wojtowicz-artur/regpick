import type { RegpickConfig } from "@/domain/models/index.js";
import { moduleSpecifiers, rewriteSpecifiers } from "./moduleSpecifiers.js";

export function applyAliases(
  content: string,
  config: Pick<RegpickConfig, "resolve">,
  file: string,
): string {
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return content;
  const aliases = Object.entries(config.resolve.aliases)
    .filter(([prefix]) => prefix.length)
    .sort(([a], [b]) => b.length - a.length);
  if (!aliases.length) return content;

  return rewriteSpecifiers(content, moduleSpecifiers(content, file), (value) => {
    const match = aliases.find(([prefix]) => value.startsWith(prefix));
    if (!match) return value;
    const [prefix, replacement] = match;
    return replacement + value.slice(prefix.length);
  });
}
