import { Schema } from "effect";
import { externalTarget, JsonConfigSchema, configOptions } from "@/domain/configModel.js";

export function createConfigJsonSchema() {
  // Effect emits the structural schema. Mirror the cross-field target rule for JSON editors.
  const { schema, definitions } = Schema.toJsonSchemaDocument(JsonConfigSchema, configOptions);
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $defs: definitions,
    ...schema,
    title: "regpick config",
    if: {
      required: ["install"],
      properties: {
        install: {
          type: "object",
          required: ["allowOutsideProject"],
          properties: { allowOutsideProject: { const: true } },
        },
      },
    },
    else: {
      properties: {
        resolve: {
          type: "object",
          properties: {
            targets: {
              type: "object",
              additionalProperties: {
                type: "string",
                not: { type: "string", pattern: externalTarget.source },
              },
            },
          },
        },
      },
    },
  };
}
