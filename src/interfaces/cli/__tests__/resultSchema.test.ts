import { readFileSync } from "node:fs";
import { expect, expectTypeOf, it } from "vitest";
import type { RegpickResult } from "@/config.js";
import type { CommandResult } from "@/domain/models/results.js";
import { resultSchema, validResult } from "@/__tests__/helpers/jsonResult.js";
import { appErrorKinds, type AppErrorKind } from "@/core/errors.js";
import { createResultJsonSchema, createResultTypes } from "../resultSchema.js";

it("publishes the schema generated from every result model and known error code", () => {
  expectTypeOf<(typeof appErrorKinds)[number]>().toEqualTypeOf<AppErrorKind>();
  expect(resultSchema).toEqual(createResultJsonSchema());
});

it("keeps the public result types in sync without exposing Effect", async () => {
  type Success = Extract<RegpickResult, { command: string }>;
  type Failure = Extract<RegpickResult, { status: "error" }>;
  expectTypeOf<CommandResult & { schemaVersion: 1 }>().toExtend<Success>();
  expectTypeOf<Failure["error"]["code"]>().toEqualTypeOf<AppErrorKind>();
  const types = readFileSync("src/sdk/results.generated.ts", "utf8");
  expect(types).toBe(await createResultTypes());
  expect(types).not.toContain("import ");
});

const update = {
  schemaVersion: 1,
  command: "update",
  status: "updates_available",
  components: [
    {
      name: "button",
      source: "ui",
      currentVersion: null,
      availableVersion: "1.1",
      files: {
        created: 1,
        modified: 0,
        conflicts: 0,
        details: [{ path: "button.ts", action: "create" }],
      },
    },
  ],
  skipped: [],
  packages: { dependencies: [], devDependencies: [] },
  warnings: [],
};

it("accepts v1 output while rejecting mismatched commands, bad counts and accidental payloads", () => {
  expect(validResult(update)).toBe(true);
  for (const change of [
    { schemaVersion: 2 },
    { command: "add" },
    { status: "preview" },
    { command: "unknown" },
    { packages: null },
    { warnings: ["unexpected"] },
    { sourceCode: "unexpected" },
  ])
    expect(validResult({ ...update, ...change })).toBe(false);
  for (const change of [
    { modified: -1 },
    { created: 0.1 },
    { details: [{ path: "button.ts", action: "create", content: "private" }] },
    { details: [{ path: "button.ts", action: "conflict", mergeIssue: "new" }] },
    { details: [{ path: "button.ts", action: "unknown" }] },
  ]) {
    const item = update.components[0];
    const files = { ...item.files, ...change };
    expect(validResult({ ...update, components: [{ ...item, files }] })).toBe(false);
  }
});

it("limits errors to recognized codes and structured details", () => {
  const error = (fields: object) => ({
    schemaVersion: 1,
    status: "error",
    error: { code: "ValidationError", message: "Failed", ...fields },
  });
  expect(validResult(error({}))).toBe(true);
  expect(validResult(error({ code: "Unknown" }))).toBe(false);
  expect(validResult(error({ cause: "stack" }))).toBe(false);
  expect(validResult(error({ details: { conflicts: ["react"] } }))).toBe(false);
});
