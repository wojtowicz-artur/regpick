import { Schema as S } from "effect";

export const resourceKind = S.String.check(
  S.isPattern(/^(?!(?:regpick|shadcn):)[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/u),
);

// The surrounding registry item is open to metadata. Keep unknown fields on
// this nested object until the check so the item decoder cannot strip them.
const fields = { kind: resourceKind, value: S.Union([S.String, S.Finite, S.Boolean, S.Null]) };
export const resourceDeclaration = S.StructWithRest(S.Struct(fields), [
  S.Record(S.String, S.Unknown),
])
  .check(
    S.makeFilter((entry) => Object.keys(entry).every((key) => Object.hasOwn(fields, key)), {
      message: "Only kind and value are allowed in a resource declaration.",
    }),
  )
  .annotate({ identifier: "resourceDeclaration" });
