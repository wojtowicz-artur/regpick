import { writeFile } from "node:fs/promises";
import { createConfigJsonSchema } from "../src/interfaces/config/jsonSchema.js";
import { createResultJsonSchema } from "../src/interfaces/cli/resultSchema.js";

for (const [name, schema] of Object.entries({
  config: createConfigJsonSchema(),
  result: createResultJsonSchema(),
})) {
  const destination = new URL(`../regpick.${name}.schema.json`, import.meta.url);
  await writeFile(destination, JSON.stringify(schema, null, 2) + "\n");
}
