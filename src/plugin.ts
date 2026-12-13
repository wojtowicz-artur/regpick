import type { FileTransform, ResourceDefinition, SourcePlugin } from "./sdk/extensions.js";
export type {
  FileTransform,
  ResourceClaim,
  ResourceDefinition,
  ResourceInput,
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

/** Experimental. The project registers this definition, the registry supplies only data. */
export function defineResource(
  definition: Omit<ResourceDefinition, "apiVersion" | "type">,
): ResourceDefinition {
  return { ...definition, type: "resource", apiVersion: 2 };
}
