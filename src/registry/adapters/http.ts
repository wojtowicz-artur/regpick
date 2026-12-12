import type { AdapterContext, RawRegistryData, RegistryAdapter } from "@/sdk/RegistryAdapter.js";
import { readManifest } from "./manifest.js";

export class HttpRegistryAdapter implements RegistryAdapter {
  readonly type = "registry-adapter" as const;
  readonly name: string = "http";

  canHandle(source: string): boolean {
    return source.startsWith("http://") || source.startsWith("https://");
  }

  async load(source: string, ctx: AdapterContext): Promise<RawRegistryData> {
    return readManifest(await ctx.http.getJson(source), source);
  }

  async loadFileContent(
    file: { path?: string; url?: string },
    item: { sourceMeta: { originalSource?: string } },
    ctx: AdapterContext,
  ): Promise<string> {
    const ref = file.url || file.path;
    if (!ref) throw new Error("File path or URL is missing");
    const fileUrl = new URL(ref, item.sourceMeta.originalSource);
    if (!["http:", "https:"].includes(fileUrl.protocol))
      throw new Error("Remote registries require HTTP(S) file URLs");
    return ctx.http.getText(fileUrl.toString());
  }
}
