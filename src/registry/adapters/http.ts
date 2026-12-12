import type { AdapterContext, RawRegistryData, RegistryAdapter } from "@/sdk/RegistryAdapter.js";
import { parseManifest } from "./manifest.js";

export class HttpRegistryAdapter implements RegistryAdapter {
  readonly type = "registry-adapter" as const;
  readonly name: string = "http";

  canHandle(source: string): boolean {
    return source.startsWith("http://") || source.startsWith("https://");
  }

  async load(source: string, ctx: AdapterContext): Promise<RawRegistryData> {
    return parseManifest(await ctx.http.getText(source), source);
  }

  async loadFileContent(
    file: { path?: string; url?: string },
    item: { sourceMeta: { originalSource?: string } },
    ctx: AdapterContext,
  ): Promise<string> {
    const ref = file.url || file.path;
    if (!ref) throw new Error("File path or URL is missing");
    const fileUrl = new URL(ref, item.sourceMeta.originalSource);
    return ctx.http.getText(fileUrl.toString());
  }
}
