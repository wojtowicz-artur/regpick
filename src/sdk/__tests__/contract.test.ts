import { expect, expectTypeOf, it } from "vitest";
import { defineConfig, type PluginConfig, type RegpickPlugin } from "@/config.js";
import { DEFAULT_CONFIG, type ResolvedRegpickConfig } from "@/domain/configModel.js";

it("keeps the public plugin settings compatible with the resolved configuration", () => {
  type Resolved = { [K in keyof ResolvedRegpickConfig]: ResolvedRegpickConfig[K] };
  expectTypeOf<PluginConfig>().toEqualTypeOf<Resolved>();

  const transform = {
    type: "transform",
    name: "target",
    transform(code, _id, { config }) {
      return config.resolve.targets["registry:file"] + "/" + code;
    },
  } satisfies RegpickPlugin;
  const resolver = {
    type: "path-resolver",
    name: "resolve",
    resolve(_file, _item, target, config) {
      return config.plugins.find((plugin) => plugin.name === "target") ? target : null;
    },
  } satisfies RegpickPlugin;
  const { plugins } = defineConfig({ plugins: [transform, resolver] });
  const config: ResolvedRegpickConfig = { ...DEFAULT_CONFIG, plugins };
  const file = transform.transform("demo.ts", "id", { cwd: ".", config });
  expect(resolver.resolve({}, { type: "registry:file", name: "demo" }, file, config)).toBe(
    "src/components/ui/demo.ts",
  );
});
