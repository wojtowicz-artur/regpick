import type { SourceContext, SourcePlugin } from "@/sdk/extensions.js";
import type { RegistryAdapter } from "@/sdk/RegistryAdapter.js";
import { parseManifest } from "./manifest.js";

// Keep the format boundary on the host. A source cannot ask the host to
// follow extra paths or URLs from untrusted manifest data.
export function sourceAdapter(
  plugin: SourcePlugin,
  offline: boolean,
  signal: AbortSignal,
): RegistryAdapter {
  const name = "source:" + plugin.name;
  return {
    type: "registry-adapter",
    name,
    canHandle: (locator) => locator.startsWith(plugin.scheme + "://"),
    async load(locator, { http }) {
      return loadSource(plugin, locator, { offline, signal, getText: (url) => http.getText(url) });
    },
    async loadFileContent() {
      throw new Error("Source plugins require inline file content.");
    },
  };
}

export async function loadSource(plugin: SourcePlugin, locator: string, context: SourceContext) {
  let data;
  try {
    data = await plugin.load(locator, context);
  } catch {
    throw new Error(`Source plugin ${plugin.name} failed to load the manifest.`);
  }
  if (typeof data !== "string" && !(data instanceof Uint8Array))
    throw new Error(`Source plugin ${plugin.name} must return text or bytes.`);
  let result;
  try {
    result = parseManifest(data, locator);
  } catch {
    // JSON syntax errors can include excerpts from a private response.
    throw new Error(`Source plugin ${plugin.name} must return a valid UTF-8 JSON manifest.`);
  }
  for (const item of result.items) {
    if (
      !item ||
      typeof item !== "object" ||
      !("files" in item) ||
      !Array.isArray(item.files) ||
      item.files.some(
        (file) =>
          !file || typeof file !== "object" || typeof file.content !== "string" || "url" in file,
      )
    )
      throw new Error(`Source plugin ${plugin.name} requires inline items and file content.`);
  }
  return result;
}
