import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["./src/index.ts", "./src/config.ts"],
  format: ["esm"],
  target: "node20",
  // Bundle just the Effect code the CLI uses. Consumers need neither Effect nor its types.
  deps: { onlyBundle: ["effect"] },
  copy: [
    {
      from: ["node_modules/effect/LICENSE", "node_modules/effect/THIRD_PARTY_NOTICES.md"],
      to: "dist/licenses/effect",
    },
  ],
  clean: true,
  minify: true,
});
