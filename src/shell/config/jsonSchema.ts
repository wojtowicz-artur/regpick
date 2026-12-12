import { JSONSchema } from "effect";
import { externalTarget, RegpickConfigSchema } from "@/domain/configModel.js";

export function createConfigJsonSchema() {
  // Effect emits the structural schema. Mirror the cross-field target rule for JSON editors.
  return {
    ...JSONSchema.make(RegpickConfigSchema, { target: "jsonSchema2020-12" }),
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
