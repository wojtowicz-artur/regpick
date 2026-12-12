import { Ajv2020 } from "ajv/dist/2020.js";
import { readFileSync } from "node:fs";
import { expect } from "vitest";

export const resultSchema = JSON.parse(readFileSync("regpick.result.schema.json", "utf8"));
const ajv = new Ajv2020({ strict: true });
export const validResult = ajv.compile(resultSchema);

export function readResult(stdout: string) {
  expect(stdout.split("\n")).toHaveLength(1);
  const output = JSON.parse(stdout);
  expect(validResult(output), ajv.errorsText(validResult.errors)).toBe(true);
  return output;
}
