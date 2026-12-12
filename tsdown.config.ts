import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["./src/index.ts", "./src/config.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  minify: true,
});
