import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globalSetup: ["./src/__tests__/helpers/globalSetup.ts"],
  },
});
