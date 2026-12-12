import { shadcnUrl } from "@/domain/registrySource.js";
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
    return super.load(shadcnUrl(source), ctx);
  }
}
