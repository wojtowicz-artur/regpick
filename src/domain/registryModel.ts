import { appError, type AppError } from "@/core/errors.js";
import { Effect, Schema as S } from "effect";

export const RegistryFileSchema = S.Struct({
  path: S.optionalWith(S.String, { exact: true }),
  target: S.optionalWith(S.String, { exact: true }),
  type: S.optionalWith(S.String, {
    exact: true,
    default: () => "registry:file",
  }),
  content: S.optionalWith(S.String, { exact: true }),
  url: S.optionalWith(S.String, { exact: true }),
});

export const RegistryItemSchema = S.Struct({
  name: S.optionalWith(S.NonEmptyString, {
    exact: true,
    default: () => "unnamed-item",
  }),
  version: S.optionalWith(S.String, { exact: true }),
  title: S.optionalWith(S.String, { exact: true }),
  description: S.optionalWith(S.String, { exact: true, default: () => "" }),
  type: S.optionalWith(S.String, {
    exact: true,
    default: () => "registry:file",
  }),
  dependencies: S.optionalWith(S.mutable(S.Array(S.String)), {
    exact: true,
    default: () => [],
  }),
  devDependencies: S.optionalWith(S.mutable(S.Array(S.String)), {
    exact: true,
    default: () => [],
  }),
  registryDependencies: S.optionalWith(S.mutable(S.Array(S.String)), {
    exact: true,
    default: () => [],
  }),
  files: S.optionalWith(S.mutable(S.Array(RegistryFileSchema)), {
    exact: true,
    default: () => [],
  }),
});

export const RegistrySourceMetaSchema = S.Struct({
  type: S.String,
  originalSource: S.optionalWith(S.String, { exact: true }),
  pluginState: S.optionalWith(S.Record({ key: S.String, value: S.Unknown }), {
    exact: true,
  }),
});

export type RegistryFile = S.Schema.Type<typeof RegistryFileSchema>;
export type RegistrySourceMeta = S.Schema.Type<typeof RegistrySourceMetaSchema>;
export type RegistryItem = S.Schema.Type<typeof RegistryItemSchema> & {
  sourceMeta: RegistrySourceMeta;
};

export function normalizeItem(
  rawItem: unknown,
  sourceMeta: RegistrySourceMeta,
): Effect.Effect<RegistryItem, AppError> {
  return Effect.gen(function* () {
    const parsed = yield* S.decodeUnknown(RegistryItemSchema)(rawItem).pipe(
      Effect.mapError((e) =>
        appError("ValidationError", `Manifest validation failed: ${e.message}`),
      ),
    );

    const name = parsed.name === "unnamed-item" && parsed.title ? parsed.title : parsed.name;
    const title = parsed.title ?? name;
    const files = parsed.files.map((file) => ({
      ...file,
      type:
        file.type === "registry:file" && parsed.type !== "registry:file" ? parsed.type : file.type,
    }));

    return {
      ...parsed,
      name,
      title,
      files,
      sourceMeta,
    };
  });
}

// Reference entries and inline components are disjoint. File paths inside
// an inline component are resolved relative to its own manifest.
export function itemReference(entry: unknown) {
  if (!entry || typeof entry !== "object" || "files" in entry) return undefined;
  for (const key of ["url", "href", "path"] as const) {
    if (Object.hasOwn(entry, key)) {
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
  name: S.optionalWith(S.NonEmptyString, { exact: true }),
  files: S.Array(S.Unknown),
});
