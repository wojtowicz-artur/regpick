import { Schema } from "effect";
import { referenceKeys, RegistryItemSchema } from "@/domain/registryModel.js";

const nonBlank = { type: "string", pattern: "\\S" };
const packages = {
  type: "array",
  items: { ...nonBlank, not: { type: "string", pattern: "^\\s*-|[\\u0000\\r\\n]" } },
};
const required = (key: string, value: boolean | object = true) => ({
  type: "object",
  properties: { [key]: value },
  required: [key],
});

// The decoder supplies field types and defaults. Add the rules that depend
// on the presence of other fields, before any adapter loads a reference.
export function createRegistryJsonSchema() {
  const { schema, definitions } = Schema.toJsonSchemaDocument(RegistryItemSchema);
  const links = referenceKeys.map((key) => required(key));
  const component = { $ref: "#/$defs/component" };
  const items = { $ref: "#/$defs/items" };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "regpick registry",
    description: "An items manifest, an array of entries or a single component with files.",
    anyOf: [
      required("items", items),
      items,
      {
        ...component,
        type: "object",
        properties: { files: true, items: false },
        required: ["files"],
      },
    ],
    $defs: {
      ...definitions,
      resourceDeclaration: { ...definitions.resourceDeclaration, additionalProperties: false },
      file: {
        ...definitions.file,
        description: "An inline source, a path relative to the manifest or a remote file URL.",
        anyOf: [required("content"), required("path", nonBlank), required("url", nonBlank)],
      },
      component: {
        ...schema,
        anyOf: [
          required("name", nonBlank),
          { type: "object", properties: { name: false, title: nonBlank }, required: ["title"] },
        ],
        allOf: [
          {
            type: "object",
            properties: {
              dependencies: packages,
              devDependencies: packages,
              registryDependencies: { type: "array", items: nonBlank },
            },
          },
        ],
      },
      reference: {
        type: "object",
        description: "A link to a single component. An optional name overrides its original name.",
        properties: {
          files: false,
          resources: false,
          name: nonBlank,
          ...Object.fromEntries(referenceKeys.map((key) => [key, nonBlank])),
        },
        anyOf: links,
      },
      items: {
        type: "array",
        items: {
          type: "object",
          // An entry with files is always inline, even when it also carries a URL.
          oneOf: [
            { $ref: "#/$defs/reference" },
            {
              ...component,
              anyOf: [
                required("files"),
                { properties: Object.fromEntries(referenceKeys.map((key) => [key, false])) },
              ],
            },
          ],
        },
      },
    },
  };
}
