import type { RegpickConfigInput } from "@/domain/configModel.js";

export type ConfigFormat = "ts" | "mjs" | "cjs" | "js" | "json";

// Keep init output usable with npx even when the project has no local regpick dependency.
export function generateConfigCode(config: RegpickConfigInput, format: ConfigFormat): string {
  if (config.plugins?.some((plugin) => typeof plugin !== "string")) {
    throw new Error(
      "Cannot serialize inline plugins. Use module paths or edit the config directly.",
    );
  }
  const object = JSON.stringify(config, null, 2);
  if (format === "json") return `${object}\n`;
  if (format === "cjs") return `module.exports = ${object};\n`;
  return `export default ${object};\n`;
}
