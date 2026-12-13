import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "./src/index.ts",
    "./src/config.ts",
    "./src/review.ts",
    "./src/write.ts",
    "./src/plugin.ts",
  ],
  format: ["esm"],
  target: "node22.13",
  // Keep the parser in a lazy chunk. Neither library's types are part of the SDK.
  deps: { onlyBundle: ["effect", "@babel/parser"] },
  copy: [
    {
      from: ["node_modules/effect/LICENSE", "node_modules/effect/THIRD_PARTY_NOTICES.md"],
      to: "dist/licenses/effect",
    },
    {
      from: ["src/integrations/shadcn/schema/LICENSE.md"],
      to: "dist/licenses/shadcn",
    },
    {
      from: ["node_modules/@babel/parser/LICENSE"],
      to: "dist/licenses/babel-parser",
    },
  ],
  clean: true,
  minify: true,
});
