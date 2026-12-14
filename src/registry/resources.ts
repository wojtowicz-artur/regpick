import { Effect, Schema as S } from "effect";
import { RegistryError } from "@/core/errors.js";
import { cssTarget, cssVariableFields } from "@/domain/cssVariables.js";
import { jsonPropertyFields, type JsonProperty } from "@/domain/jsonProperties.js";
import type { CssVariable } from "@/domain/models/state.js";
import type { RegistryItem as ResolvedItem } from "@/domain/models/registry.js";
import type { RegistryItem } from "@/domain/registryModel.js";
import type { ResourceDefinition } from "@/sdk/extensions.js";

export const decodeResourceClaims = S.decodeUnknownSync(
  S.NonEmptyArray(
    S.Union([
      S.Struct({ kind: S.Literal("json-property"), ...jsonPropertyFields }),
      S.Struct({ kind: S.Literal("css-variable"), path: cssTarget, ...cssVariableFields }),
    ]),
  ),
  { onExcessProperty: "error" },
);

// Only configured definitions can translate registry data. Discard the input
// and validate every output before it reaches planning or project state.
export function createResourceResolver(definitions: readonly ResourceDefinition[]) {
  const handlers = new Map(definitions.map((definition) => [definition.name, definition]));
  return (item: RegistryItem): Effect.Effect<ResolvedItem, RegistryError> => {
    if (!item.resources) return Effect.succeed(item);
    const { resources, ...component } = item;
    return Effect.gen(function* () {
      const resourceOrigins: NonNullable<ResolvedItem["resourceOrigins"]>[number][] = [];
      const properties: JsonProperty[] = [...(item.jsonProperties ?? [])];
      const variables: Omit<CssVariable, "managed">[] = [];
      for (const [index, { kind, value }] of resources.entries()) {
        const location = `${item.name} resources[${index}]`;
        const definition = handlers.get(kind);
        if (!definition)
          return yield* new RegistryError({
            message: `Missing resource definition for ${kind} in ${location}.`,
          });
        const result = yield* Effect.tryPromise({
          try: async () => definition.resolve({ component: item.name, value }),
          catch: () =>
            new RegistryError({
              message: `Resource definition ${kind} failed for ${location}. Check its value.`,
            }),
        });
        const claims = yield* Effect.try({
          try: () => decodeResourceClaims(result),
          catch: () =>
            new RegistryError({
              message: `Resource ${kind} in ${location} must resolve to valid JSON properties or CSS variables.`,
            }),
        });
        for (const { kind: _kind, ...claim } of claims) {
          const { path } = claim;
          resourceOrigins.push({
            type: "resource",
            apiVersion: 2,
            name: definition.name,
            version: definition.version,
            target:
              "pointer" in claim
                ? { kind: "json-property", path, pointer: claim.pointer }
                : { kind: "css-variable", path, selector: claim.selector, name: claim.name },
          });
          if ("pointer" in claim) properties.push(claim);
          else variables.push(claim);
        }
      }
      return {
        ...component,
        ...(resourceOrigins.length && { resourceOrigins }),
        ...(properties.length && { jsonProperties: properties }),
        ...(variables.length && { cssVariables: variables }),
      };
    });
  };
}
