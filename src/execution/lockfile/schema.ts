import { Schema as S } from "effect";
import { jsonPropertyFields } from "@/domain/jsonProperties.js";
import { cssVariableFields } from "@/domain/cssVariables.js";
import { shadcnImports, shadcnTransform } from "@/domain/namespaces.js";

// Retain extension fields when older state is read, recovered or rewritten.
export function stateRecord<const Fields extends S.Struct.Fields>(fields: Fields) {
  return S.StructWithRest(S.Struct(fields), [S.Record(S.String, S.Unknown)]);
}

const variable = S.Struct({
  path: S.NonEmptyString.check(
    S.makeFilter(
      (path) =>
        path.endsWith(".css") &&
        !/[\\:]/.test(path) &&
        [...path].every((c) => c >= " ") &&
        !path.split("/").some((part) => !part || part === "." || part === ".."),
    ),
  ),
  ...cssVariableFields,
  managed: S.Boolean,
});

const property = S.Struct({ ...jsonPropertyFields, managed: S.Boolean });

const component = stateRecord({
  jsonProperties: S.optionalKey(S.Array(stateRecord(property.fields))),
  cssVariables: S.optionalKey(S.Array(stateRecord(variable.fields))),
  name: S.optional(S.NonEmptyString),
  portableBases: S.optional(S.Boolean),
  shadcnImports: S.optional(shadcnImports),
  skippedPaths: S.optional(S.mutable(S.Array(S.NonEmptyString))),
  devDependencies: S.optional(S.mutable(S.Array(S.String))),
  registryDependencies: S.optional(S.mutable(S.Array(S.String))),
  version: S.optional(S.String),
  installedAt: S.String,
  source: S.optional(S.String),
  dependencies: S.optional(S.mutable(S.Array(S.String))),
  files: S.mutable(
    S.Array(
      stateRecord({
        path: S.NonEmptyString,
        hash: S.optional(S.String),
        shadcnTransform: S.optional(shadcnTransform),
      }),
    ),
  ),
});

export const readableLockfileVersions = [3, 4, 5] as const;
export const LockfileSchema = stateRecord({
  // Accept older files only when their component records are compatible.
  lockfileVersion: S.Literals(readableLockfileVersions),
  components: S.Record(S.String, S.mutableKey(component)),
}).check(
  S.makeFilter(
    (state) =>
      state.lockfileVersion === 5 ||
      !Object.values(state.components).some((record) => record.jsonProperties?.length),
    { message: "JSON property claims require lockfile version 5." },
  ),
  S.makeFilter(
    (state) =>
      state.lockfileVersion >= 4 ||
      !Object.values(state.components).some((record) => record.cssVariables?.length),
    { message: "CSS variable claims require lockfile version 4." },
  ),
);

export type RegpickLockfile = typeof LockfileSchema.Type;
