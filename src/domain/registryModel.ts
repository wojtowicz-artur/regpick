import { appError, type AppError } from "@/core/errors.js";
import { Effect, Schema as S } from "effect";
import { resourceDeclaration } from "./resourceDeclaration.js";
import { jsonProperty } from "./jsonProperties.js";
import { shadcnImports } from "./namespaces.js";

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

export const RegistrySourceMetaSchema = S.Struct({
  type: S.String,
  originalSource: S.optionalKey(S.String),
  missingName: S.optionalKey(S.Boolean),
  unsupported: S.optionalKey(S.Array(S.String)),
  shadcnImports: S.optionalKey(shadcnImports),
  pluginState: S.optionalKey(S.Record(S.String, S.Unknown)),
});

export type RegistryFile = typeof RegistryFileSchema.Type;
export type RegistrySourceMeta = typeof RegistrySourceMetaSchema.Type;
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

export function normalizeItem(
  rawItem: unknown,
  sourceMeta: RegistrySourceMeta,
): Effect.Effect<RegistryItem, AppError> {
  return Effect.gen(function* () {
    const parsed = yield* S.decodeUnknownEffect(RegistryItemSchema)(rawItem).pipe(
      Effect.mapError((e) =>
        appError("ValidationError", `Manifest validation failed: ${e.message}`),
      ),
    );

    if (sourceMeta.type === "shadcn" && parsed.resources)
      return yield* appError("ValidationError", "resources requires a native Regpick manifest.");
    if (sourceMeta.type === "shadcn" && parsed.jsonProperties)
      return yield* appError(
        "ValidationError",
        "jsonProperties requires a native Regpick manifest.",
      );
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
}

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
