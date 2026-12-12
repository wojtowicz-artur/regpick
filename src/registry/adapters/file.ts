import path from "node:path";
import { fileURLToPath } from "node:url";
import { relativeRegistryPath } from "@/domain/registrySource.js";
import type { AdapterContext, RawRegistryData, RegistryAdapter } from "@/sdk/RegistryAdapter.js";
import { parseManifest } from "./manifest.js";

export function localPath(source: string) {
  return source.startsWith("file://") ? fileURLToPath(source) : relativeRegistryPath(source);
}

export function isLocalSource(source: string) {
  return source.startsWith("file://") || !/^[a-z][\w+.-]*:\/\//i.test(source);
}

export class FileRegistryAdapter implements RegistryAdapter {
  readonly type = "registry-adapter" as const;
  readonly name: string = "file";

  canHandle(source: string): boolean {
    return isLocalSource(source) && source.endsWith(".json");
  }

  async load(source: string, ctx: AdapterContext): Promise<RawRegistryData> {
    const file = localPath(source);
    const content = await ctx.fs.readFile(path.resolve(ctx.cwd, file), "utf-8");
    return parseManifest(content, file);
  }

  async loadFileContent(
    file: { path?: string },
    item: { sourceMeta: { originalSource?: string } },
    ctx: AdapterContext,
  ): Promise<string> {
    if (!file.path) throw new Error("File path is missing");
    const manifest = localPath(item.sourceMeta.originalSource ?? "");
    const fullPath = path.resolve(ctx.cwd, path.dirname(manifest), relativeRegistryPath(file.path));
    const content = await ctx.fs.readFile(fullPath, "utf-8");
    return typeof content === "string" ? content : new TextDecoder().decode(content);
  }
}
