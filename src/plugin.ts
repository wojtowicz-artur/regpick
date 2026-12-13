import type { FileTransform, SourcePlugin } from "./sdk/extensions.js";
export type {
  FileTransform,
  SourcePlugin,
  SourceContext,
  TransformInput,
} from "./sdk/extensions.js";

export function defineSource(source: Omit<SourcePlugin, "apiVersion" | "type">): SourcePlugin {
  return { ...source, type: "source", apiVersion: 1 };
}

export function defineTransform(
  transform: Omit<FileTransform, "apiVersion" | "type">,
): FileTransform {
  return { ...transform, type: "file-transform", apiVersion: 1 };
}
