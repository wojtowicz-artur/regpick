import type { AdapterContext, RawRegistryData } from "@/sdk/RegistryAdapter.js";
import { HttpRegistryAdapter } from "./http.js";

export class ShadcnRegistryAdapter extends HttpRegistryAdapter {
  override readonly name = "shadcn-v4";

  override canHandle(source: string): boolean {
    return (
      source.startsWith("shadcn://") ||
      (super.canHandle(source) &&
        (source.includes("ui.shadcn.com") || (source.includes("/r/") && source.endsWith(".json"))))
    );
  }

  override load(source: string, ctx: AdapterContext): Promise<RawRegistryData> {
    return super.load(this.normalizeUrl(source), ctx);
  }

  private normalizeUrl(source: string): string {
    if (source.startsWith("shadcn://")) {
      return `https://ui.shadcn.com/r/${source.slice("shadcn://".length)}`;
    }
    const url = new URL(source);
    if (url.hostname === "github.com" && url.pathname.includes("/blob/")) {
      url.hostname = "raw.githubusercontent.com";
      url.pathname = url.pathname.replace("/blob/", "/");
      return url.toString();
    }
    return source;
  }
}
