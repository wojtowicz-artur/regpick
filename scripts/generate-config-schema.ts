import { writeFile } from "node:fs/promises";
import { createConfigJsonSchema } from "../src/interfaces/config/jsonSchema.js";

const destination = new URL("../regpick.config.schema.json", import.meta.url);
await writeFile(destination, JSON.stringify(createConfigJsonSchema(), null, 2) + "\n");
