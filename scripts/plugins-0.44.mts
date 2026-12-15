// Compile with the 0.44.0 declarations. Keep the emitted module unchanged on upgrade.
import { readFile } from "node:fs/promises";
import { defineResource, defineSource, defineTransform } from "regpick/plugin";

export default {
  install: { jsonTargets: ["tokens.json"] },
  plugins: [
    defineSource({
      name: "catalog",
      version: "1",
      scheme: "studio",
      async load(locator, { offline }) {
        if (locator !== "studio://ui" || !offline) throw new Error("Unexpected request");
        return readFile("catalog.json");
      },
    }),
    defineTransform({
      name: "banner",
      version: "1",
      transform: ({ component, content }) => `// ${component}\n${content}`,
    }),
    defineResource({
      name: "studio:size",
      version: process.env.STUDIO_SIZE_VERSION ?? "1",
      resolve: ({ value }) => [
        { kind: "json-property", path: "tokens.json", pointer: "/size", value },
      ],
    }),
  ] as const,
};
