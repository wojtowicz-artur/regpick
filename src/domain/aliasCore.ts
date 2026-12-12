import type { RegpickConfig } from "@/domain/models/index.js";
import { moduleSpecifiers } from "./moduleSpecifiers.js";

function quote(value: string, delimiter: string) {
  const json = JSON.stringify(value);
  return delimiter === "'" ? "'" + json.slice(1, -1).replaceAll("'", "\\'") + "'" : json;
}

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

  let result = "";
  let offset = 0;
  for (const { start, end, value } of moduleSpecifiers(content, file)) {
    const match = aliases.find(([prefix]) => value.startsWith(prefix));
    if (!match) continue;
    const [prefix, replacement] = match;
    const rewritten = replacement + value.slice(prefix.length);
    if (rewritten === value) continue;
    result += content.slice(offset, start) + quote(rewritten, content[start]);
    offset = end;
  }
  return result + content.slice(offset);
}
