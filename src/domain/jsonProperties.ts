import { Schema as S } from "effect";

// Keep paths portable and reserve executable configuration, package manifests
// and Regpick's own state. The consumer must also opt into each exact path.
export const jsonTarget = S.String.check(
  S.isPattern(
    /^(?!(?:.*\/)?(?:package|package-lock|npm-shrinkwrap|regpick[^/]*|components|tsconfig[^/]*|jsconfig[^/]*)\.json$)(?!(?:.*\/)?node_modules\/)(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.json$/u,
  ),
);

// A deliberately small subset of JSON Pointer. Only object members can be
// owned. Intermediate objects must exist and are never created or removed.
export const jsonPropertyFields = {
  path: jsonTarget,
  pointer: S.String.check(
    S.isPattern(/^(?:\/(?!(?:__proto__|constructor|prototype)(?:\/|$))[A-Za-z_][A-Za-z0-9_-]*)+$/u),
  ),
  value: S.Union([S.String, S.Finite, S.Boolean, S.Null]),
};
export const jsonProperty = S.Struct(jsonPropertyFields);
export type JsonProperty = typeof jsonProperty.Type;
