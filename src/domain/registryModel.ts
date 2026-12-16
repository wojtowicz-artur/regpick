import { ValidationError } from "@/core/errors.js";
import { Effect, Schema as S } from "effect";
import { resourceDeclaration } from "./resourceDeclaration.js";
import { jsonProperty } from "./jsonProperties.js";
import type { ShadcnImports } from "./namespaces.js";

export const RegistryFileSchema = S.Struct({
  path: S.optionalKey(S.String),
  target: S.optionalKey(S.String),
  type: S.String.pipe(S.withDecodingDefaultKey(Effect.succeed("registry:file"))),
  content: S.optionalKey(S.String),
  url: S.optionalKey(S.String),
}).annotate({ identifier: "file" });

export const RegistryItemSchema = S.Struct({
  resources: S.optionalKey(S.Array(resourceDeclaration)),
  jsonProperties: S.optionalKey(S.Array(jsonProperty)),
  name: S.optionalKey(S.NonEmptyString),
  version: S.optionalKey(S.String),
  title: S.optionalKey(S.String),
  description: S.String.pipe(S.withDecodingDefaultKey(Effect.succeed(""))),
  type: S.String.pipe(S.withDecodingDefaultKey(Effect.succeed("registry:file"))),
  dependencies: S.mutable(S.Array(S.String)).pipe(S.withDecodingDefaultKey(Effect.sync(() => []))),
  devDependencies: S.mutable(S.Array(S.String)).pipe(
    S.withDecodingDefaultKey(Effect.sync(() => [])),
  ),
  registryDependencies: S.mutable(S.Array(S.String)).pipe(
    S.withDecodingDefaultKey(Effect.sync(() => [])),
  ),
  files: S.mutable(S.Array(RegistryFileSchema)).pipe(
    S.withDecodingDefaultKey(Effect.sync(() => [])),
  ),
});

// Host metadata is constructed after decoding. It is never read from a manifest.
export type RegistrySourceMeta = {
  readonly type: string;
  readonly originalSource?: string;
  readonly missingName?: boolean;
  readonly unsupported?: readonly string[];
  readonly shadcnImports?: ShadcnImports;
  readonly inheritedHash?: string;
};

export type RegistryItem = typeof RegistryItemSchema.Type & {
  name: string;
  sourceMeta: RegistrySourceMeta;
};

// These shadcn fields request project mutations beyond source files and
// dependencies. Retain the operation names only, never the values of envVars.
export function unsupportedOperations(raw: unknown) {
  if (!raw || typeof raw !== "object") return [];
  const item = raw as Record<string, unknown>;
  const fields = ["css", "cssVars", "tailwind", "envVars", "font", "extends"].filter((key) => {
    const value = item[key];
    return (
      value !== undefined &&
      value !== null &&
      (typeof value !== "object" || Object.keys(value).length > 0)
    );
  });
  if (
    typeof item.type === "string" &&
    [
      "registry:style",
      "registry:theme",
      "registry:font",
      "registry:base",
      "registry:icon-library",
    ].includes(item.type)
  )
    fields.push(item.type);
  return fields;
}

const decodeItem = S.decodeUnknownEffect(RegistryItemSchema);

export const normalizeItem = Effect.fnUntraced(function* (
  rawItem: unknown,
  sourceMeta: RegistrySourceMeta,
): Effect.fn.Return<RegistryItem, ValidationError> {
  const parsed = yield* decodeItem(rawItem).pipe(
    Effect.mapError(
      (e) => new ValidationError({ message: `Manifest validation failed: ${e.message}` }),
    ),
  );

  if (sourceMeta.type === "shadcn" && parsed.resources)
    return yield* new ValidationError({ message: "resources requires a native Regpick manifest." });
  if (sourceMeta.type === "shadcn" && parsed.jsonProperties)
    return yield* new ValidationError({
      message: "jsonProperties requires a native Regpick manifest.",
    });
  const unsupported = unsupportedOperations(rawItem);
  const meta = unsupported.length ? { ...sourceMeta, unsupported } : sourceMeta;
  const name = parsed.name ?? (parsed.title || "unnamed-item");
  const title = parsed.title ?? name;
  // A block can include registry:file entries with explicit destinations.
  // Replacing their type with registry:block would lose the file semantics.
  const files = parsed.files.map((file) => ({
    ...file,
    type: file.type === "registry:file" && !file.target ? parsed.type : file.type,
  }));

  return {
    ...parsed,
    name,
    title,
    files,
    sourceMeta: !parsed.name && !parsed.title ? { ...meta, missingName: true } : meta,
  };
});

export const referenceKeys = ["url", "href", "path"] as const;

// Reference entries and inline components are disjoint. File paths inside
// an inline component are resolved relative to its own manifest.
export function itemReference(entry: unknown) {
  if (!entry || typeof entry !== "object" || "files" in entry) return undefined;
  for (const key of referenceKeys) {
    if (Object.hasOwn(entry, key)) {
      if ("resources" in entry) throw new Error("Declare resources on the referenced component.");
      const value = (entry as Record<string, unknown>)[key];
      if (typeof value !== "string" || !value.trim())
        throw new Error(`Invalid registry reference: ${key}`);
      return value;
    }
  }
  return undefined;
}

export const ArrayManifestSchema = S.Array(S.Unknown);

export const ObjectWithItemsManifestSchema = S.Struct({
  items: S.Array(S.Unknown),
});

export const SingleItemManifestSchema = S.Struct({
  name: S.optionalKey(S.NonEmptyString),
  files: S.Array(S.Unknown),
});
