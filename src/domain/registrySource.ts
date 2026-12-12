import path from "node:path";
import { fileURLToPath } from "node:url";

export function resolveRegistrySource(input: string, sources: Record<string, string>): string {
  return Object.hasOwn(sources, input) && sources[input] ? sources[input] : input;
}

const remote = /^[a-z][\w+.-]*:\/\//i;

// Relative registry paths travel with a checkout. A directory adapter or
// registry author may have written them using the other platform's separator.
export function relativeRegistryPath(source: string) {
  return path.win32.isAbsolute(source) ? source : source.replaceAll("\\", "/");
}

export function registryId(source: string, cwd: string) {
  return remote.test(source) ? source : path.resolve(cwd, relativeRegistryPath(source));
}

export function shadcnUrl(source: string) {
  if (source.startsWith("shadcn://"))
    return "https://ui.shadcn.com/r/" + source.slice("shadcn://".length);
  const url = new URL(source);
  if (url.hostname === "github.com" && url.pathname.includes("/blob/")) {
    url.hostname = "raw.githubusercontent.com";
    url.pathname = url.pathname.replace("/blob/", "/");
    return url.toString();
  }
  return source;
}

// Match both direct adapter sources and the manifest locations saved by the
// built-in directory, file-URL and shadcn adapters. No registry I/O is needed.
export function registryFilterIds(source: string, cwd: string) {
  const ids = new Set([registryId(source, cwd)]);
  if (source.startsWith("file://")) source = fileURLToPath(source);
  if (!remote.test(source)) {
    const file = source.endsWith(".json") ? source : path.join(source, "registry.json");
    ids.add(registryId(file, cwd));
  } else if (/^(shadcn|https?):\/\//.test(source)) {
    ids.add(shadcnUrl(source));
  }
  return ids;
}
