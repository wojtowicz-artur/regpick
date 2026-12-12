import { writeFile } from "node:fs/promises";
import { createConfigJsonSchema } from "../src/interfaces/config/jsonSchema.js";
import { createResultJsonSchema, createResultTypes } from "../src/interfaces/cli/resultSchema.js";
import { createRegistryJsonSchema } from "../src/registry/jsonSchema.js";

for (const [name, schema] of Object.entries({
  config: createConfigJsonSchema(),
  registry: createRegistryJsonSchema(),
  result: createResultJsonSchema(),
})) {
  const destination = new URL(`../regpick.${name}.schema.json`, import.meta.url);
  await writeFile(destination, JSON.stringify(schema, null, 2) + "\n");
}

await writeFile(
  new URL("../src/sdk/results.generated.ts", import.meta.url),
  await createResultTypes(),
);
