import { Schema as S } from "effect";

// The workflows use these types without loading the schema at runtime.
// npm run schema:generate derives the wire contract from the same shapes.
export const text = S.String;
export const nullable = S.NullOr(text);
export const sha256 = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
export const count = S.Int.check(S.isGreaterThanOrEqualTo(0));
export const component = { name: text, source: nullable };
export const componentId = S.Struct(component).annotate({ identifier: "ComponentId" });
export const findings = S.Literals(["ok", "issues_found"]);
const requirement = S.Struct({
  component: text,
  source: S.optionalKey(text),
  version: S.optionalKey(text),
});
const dependency = {
  package: text,
  declared: S.optionalKey(text),
  requirements: S.mutable(S.Array(requirement)),
  reason: S.Literals(["incompatible", "ambiguous", "unverified"]),
};
export const dependencyIssue = S.Struct(dependency).annotate({ identifier: "DependencyIssue" });
export const conflict = S.Struct({
  code: S.Literal("dependency_conflict"),
  ...dependency,
}).annotate({
  identifier: "DependencyConflict",
});
export type DependencyIssue = typeof dependencyIssue.Type;

export const validationDetails = S.Union([
  S.Struct({ conflicts: S.Array(dependencyIssue) }),
  S.Struct({ unverifiedComponents: S.Array(componentId) }),
  S.Struct({
    dependents: S.Array(S.Struct({ name: text, source: nullable, dependency: text })),
  }),
]);
export type ValidationDetails = typeof validationDetails.Type;
