import { Effect } from "effect";
import type { RegistryContext } from "./port.js";
import type { SourceContext, SourcePlugin } from "@/sdk/extensions.js";
import { parseManifest } from "./manifest.js";

// Only the public SourceContext callback needs an Effect-to-Promise bridge.
// Forward interruption of this specific load, including failure of a sibling reference.
export const readSource = (
  plugin: SourcePlugin,
  locator: string,
  http: RegistryContext["http"],
  offline: boolean,
  signal?: AbortSignal,
) =>
  Effect.tryPromise({
    try: (interrupted) => {
      const abort = signal ? AbortSignal.any([signal, interrupted]) : interrupted;
      return loadSource(plugin, locator, {
        offline,
        signal: abort,
        getText: (url) => Effect.runPromise(http.getText(url), { signal: abort }),
      });
    },
    catch: (cause) => (cause instanceof Error ? cause.message : "Cannot load registry."),
  });

// Keep the format boundary on the host. A source cannot ask the host to
// follow extra paths or URLs from untrusted manifest data.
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
