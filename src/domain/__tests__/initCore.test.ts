import { expect, it } from "vitest";
import { decideInit } from "@/domain/initCore.js";

it.each([
  { exists: false, flags: {}, expected: "write" },
  { exists: false, flags: { yes: true }, expected: "write" },
  { exists: true, flags: {}, expected: "ask-overwrite" },
  { exists: true, flags: { yes: true }, expected: "keep" },
  { exists: true, flags: { force: true }, expected: "write" },
  { exists: true, flags: { force: true, yes: true }, expected: "write" },
])("chooses $expected when exists=$exists and flags=$flags", ({ exists, flags, expected }) => {
  expect(decideInit(exists, { cwd: ".", ...flags })).toBe(expected);
});
