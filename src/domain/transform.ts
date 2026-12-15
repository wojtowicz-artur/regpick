import type { FileTransform, TransformInput } from "@/sdk/extensions.js";

export class InvalidTransformResult extends Error {}

export async function runTransform(plugin: FileTransform, input: TransformInput) {
  const value = await plugin.transform(input);
  if (value !== null && typeof value !== "string")
    throw new InvalidTransformResult("Invalid transform result.");
  return value;
}
