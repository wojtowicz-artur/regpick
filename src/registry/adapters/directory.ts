import path from "node:path";
import type { AdapterContext, RawRegistryData } from "@/sdk/RegistryAdapter.js";
import { FileRegistryAdapter, isLocalSource, localPath } from "./file.js";

export class DirectoryRegistryAdapter extends FileRegistryAdapter {
  override readonly name = "directory";

  override canHandle(source: string): boolean {
    return isLocalSource(source) && !source.endsWith(".json");
  }

  override async load(source: string, ctx: AdapterContext): Promise<RawRegistryData> {
    const directory = localPath(source);
    const manifest = path.join(directory, "registry.json");
    if (!ctx.fs.existsSync(path.resolve(ctx.cwd, manifest))) {
      throw new Error(`No registry.json found in directory: ${directory}`);
    }
    return super.load(manifest, ctx);
  }
}
