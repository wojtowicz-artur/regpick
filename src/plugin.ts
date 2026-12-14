import type {
  FileTransform,
  ResourceDefinition,
  SourcePlugin,
  SourceFixture,
  ResourceInput,
  ResourceClaim,
  TransformInput,
} from "./sdk/extensions.js";
export type {
  FileTransform,
  ResourceClaim,
  ResourceDefinition,
  ResourceInput,
  SourcePlugin,
  SourceFixture,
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

// Keep validation and the test runner out of the extension initialization path.

/** Experimental. Run a trusted resource resolver twice and check the returned claims. */
export async function testResource(
  plugin: ResourceDefinition,
  input: ResourceInput,
): Promise<readonly ResourceClaim[]> {
  return (await import("./pluginTests.js")).checkResource(plugin, input);
}

/** Experimental. Verify deterministic transform output. A null result keeps the input. */
export async function testTransform(
  plugin: FileTransform,
  input: TransformInput,
): Promise<string | null> {
  return (await import("./pluginTests.js")).checkTransform(plugin, input);
}

/** Experimental. Load a trusted inline source twice with fixture-only HTTP responses. */
export async function testSource(
  plugin: SourcePlugin,
  fixture: SourceFixture,
): Promise<readonly string[]> {
  return (await import("./pluginTests.js")).checkSource(plugin, fixture);
}

/** Experimental. Check a set of declarations that will be installed together. */
export async function testResources(
  cases: readonly { readonly plugin: ResourceDefinition; readonly input: ResourceInput }[],
): Promise<readonly (readonly ResourceClaim[])[]> {
  return (await import("./pluginTests.js")).checkResources(cases);
}
