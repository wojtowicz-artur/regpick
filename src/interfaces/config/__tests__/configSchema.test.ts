import { Ajv2020 } from "ajv/dist/2020.js";
import { Schema as S } from "effect";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, RegpickConfigSchema, configOptions } from "@/domain/configModel.js";
import { defineResource, defineSource, defineTransform } from "@/plugin.js";
import { defineConfig } from "@/config.js";
import { createConfigJsonSchema } from "@/interfaces/config/jsonSchema.js";

const schema = createConfigJsonSchema();
const validateJson = new Ajv2020({ strict: true }).compile(schema);
const decode = S.decodeUnknownResult(RegpickConfigSchema, configOptions);

describe("published configuration schema", () => {
  it("is generated from the current domain model (npm run schema:generate)", () => {
    const file = readFileSync("regpick.config.schema.json", "utf8");
    expect(JSON.parse(file)).toEqual(schema);
  });

  it.each([
    { input: {}, valid: true },
    { input: DEFAULT_CONFIG, valid: true },
    {
      input: {
        $schema: "./regpick.config.schema.json",
        registry: { sources: { icons: "./icons" } },
      },
      valid: true,
    },
    {
      input: { resolve: { targets: { icon: "src/icons" }, aliases: { "@/lib": "~/lib" } } },
      valid: true,
    },
    { input: { plugins: ["./plugin.mjs"], install: { packageManager: "custom" } }, valid: true },
    {
      input: { resolve: { targets: { icon: "../icons" } }, install: { allowOutsideProject: true } },
      valid: true,
    },
    { input: { resolve: { targets: { icon: "../icons" } } }, valid: false },
    {
      input: { resolve: { targets: { icon: "/icons" } }, install: { allowOutsideProject: false } },
      valid: false,
    },
    { input: { registry: { sources: { foo: 42 } } }, valid: false },
    { input: { registry: { preferManifestTarget: "false" } }, valid: false },
    { input: { install: { packageManager: "" } }, valid: false },
    { input: { install: { overwritePolicy: "replace" } }, valid: false },
    { input: { install: { overwritePolicy: null } }, valid: false },
    { input: { plugins: [{}] }, valid: false },
    { input: { plugins: [""] }, valid: false },
    {
      input: { install: { cssTargets: ["src/styles/theme.css"], jsonTargets: ["tokens.json"] } },
      valid: true,
    },
    {
      input: { install: { cssTargets: ["../theme.css"], allowOutsideProject: true } },
      valid: false,
    },
    { input: { install: { cssTargets: ["src/node_modules/other/theme.css"] } }, valid: false },
    { input: { install: { cssTargets: ["theme.json"] } }, valid: false },
    { input: { install: { jsonTargets: ["package.json"] } }, valid: false },
    { input: { registryUrl: "./missing.json" }, valid: false },
    { input: { install: { targetPath: "./src" } }, valid: false },
    { input: { targetsByType: {} }, valid: false },
  ])("agrees with the runtime on $input", ({ input, valid }) => {
    expect(validateJson(input)).toBe(valid);
    expect(decode(input)._tag).toBe(valid ? "Success" : "Failure");
  });

  it("types partial JS configurations and validates inline plugin methods", () => {
    const input = defineConfig({
      install: { overwritePolicy: "skip" },
      plugins: [
        {
          type: "file-transform",
          apiVersion: 1,
          version: "1",
          name: "test",
          transform: ({ content: code }) => code.toUpperCase(),
        },
      ],
    });
    expect(decode(input)._tag).toBe("Success");
    expect(
      decode({
        plugins: [
          { type: "file-transform", apiVersion: 1, version: "1", name: "bad", transform: true },
        ],
      })._tag,
    ).toBe("Failure");
    expect(validateJson(input)).toBe(false);
  });

  it("validates the extension API version and reserves built-in URL schemes", () => {
    const source = defineSource({
      name: "team",
      scheme: "team",
      version: "1",
      load: async () => "[]",
    });
    const transform = defineTransform({ name: "banner", version: "1", transform: () => null });
    expect(decode({ plugins: [source, transform] })._tag).toBe("Success");
    for (const scheme of [
      "http",
      "https",
      "shadcn",
      "components",
      "file",
      "C",
      "a",
      "@team",
      "Team",
    ]) {
      expect(decode({ plugins: [{ ...source, scheme }] })._tag).toBe("Failure");
    }
    for (const plugin of [source, transform]) {
      for (const invalid of [{ name: "" }, { version: " " }, { apiVersion: 2 }]) {
        expect(decode({ plugins: [{ ...plugin, ...invalid }] })._tag).toBe("Failure");
      }
    }
  });

  it("requires a versioned resource definition with a namespaced name and a resolver", () => {
    const resource = defineResource({
      name: "team:radius",
      version: "1",
      resolve: ({ value }) => [
        { kind: "json-property", path: "theme.json", pointer: "/radius", value },
      ],
    });
    expect(resource.apiVersion).toBe(2);
    expect(decode(defineConfig({ plugins: [resource] }))._tag).toBe("Success");
    for (const invalid of [
      { name: "radius" },
      { name: "regpick:radius" },
      { name: "shadcn:radius" },
      { name: "team:../file" },
      { version: " " },
      { apiVersion: 1 },
      { resolve: "module" },
    ])
      expect(decode({ plugins: [{ ...resource, ...invalid }] })._tag).toBe("Failure");
  });

  it("uses the same defaults when entire sections or individual settings are omitted", () => {
    const config = S.decodeUnknownSync(RegpickConfigSchema)({
      install: {},
      registry: {},
      resolve: {},
    });
    expect(config).toEqual(DEFAULT_CONFIG);
    expect(config.resolve.targets["registry:icon"]).toBe("src/components/ui/icons");
    expect(config.install.allowOutsideProject).toBe(false);
  });
});
