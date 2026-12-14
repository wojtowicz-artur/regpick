import { expect, expectTypeOf, it } from "vitest";
import {
  defineConfig,
  type ConflictReport,
  type ResourceKind,
  type PackageExecution,
  type PluginConfig,
  type RegpickPlugin,
  type RegpickConfig,
  type RegpickConfigInput,
} from "@/config.js";
import {
  DEFAULT_CONFIG,
  type ResolvedRegpickConfig,
  type RegpickConfigSchema,
} from "@/domain/configModel.js";
import type { PackageExecution as EngineExecution } from "@/engine/executionPlan.js";

import type { Resource } from "@/domain/resources.js";

it("keeps all engine kinds represented in the shared conflict report", () => {
  expectTypeOf<ResourceKind>().toEqualTypeOf<Resource["kind"]>();
  expectTypeOf<ConflictReport["counts"]>().toEqualTypeOf<Readonly<Record<ResourceKind, number>>>();
});

it("keeps the public and planned package commands mutually assignable", () => {
  expectTypeOf<PackageExecution>().toExtend<EngineExecution>();
  expectTypeOf<EngineExecution>().toExtend<PackageExecution>();
});

it("matches the public config types to the runtime decoder", () => {
  type FullConfig = { [K in keyof RegpickConfig]: RegpickConfig[K] };
  expectTypeOf<FullConfig>().toEqualTypeOf<typeof RegpickConfigSchema.Type>();
  expectTypeOf<RegpickConfigInput>().toEqualTypeOf<typeof RegpickConfigSchema.Encoded>();
});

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
