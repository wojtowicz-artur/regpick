import { Schema as S } from "effect";

// Shorthand imports in shadcn can resolve differently for a single item
// and a batch. Store the chosen alias key, never a path or source text.
export const shadcnImports = S.Record(S.String, S.Literals(["components", "ui"]));
export type ShadcnImports = typeof shadcnImports.Type;

// Missing in pre-0.36 locks. Such files keep the original utils alias.
export const shadcnTransform = S.Struct({
  cn: S.optionalKey(S.Literal("declared")),
  useClient: S.optionalKey(S.Literal("keep")),
});
export type ShadcnTransform = typeof shadcnTransform.Type;

// Only the built-in adapter can supply these inputs, never a JSON manifest.
export const shadcnVariants = Symbol("shadcnVariants");

// All items in a components.json graph share the same source. The qualified
// name is part of each record and each dependency edge (including @shadcn).
export const componentsSource = "components://shadcn";
export const namespacePattern = /^@[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
export const itemPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function namespaceOf(value: string) {
  const [scope, name, ...extra] = value.split("/");
  return !extra.length &&
    namespacePattern.test(scope) &&
    (name === undefined || itemPattern.test(name))
    ? scope
    : undefined;
}

export function isQualified(value: string) {
  return value.includes("/") && !!namespaceOf(value);
}

// A short name under --registry @acme only addresses @acme/name. A fully
// qualified exclusion can still keep a transitive @shadcn dependency.
export function installedNameFilter(selection: readonly string[], registry?: string) {
  const values = new Set(selection);
  return (source: string | undefined, name: string) => {
    if (values.has(name)) return true;
    if (source !== componentsSource || !isQualified(name)) return false;
    const [scope, local] = name.split("/");
    return (!registry || scope === registry) && values.has(local);
  };
}

// Each shadcn namespace counts as a separate registry in a preview.
export function registryIdentity(source: string, component: string) {
  return source === componentsSource ? (namespaceOf(component) ?? source) : source;
}
