import { expect, it } from "vitest";
import { planDependencies } from "../dependencies.js";

it("keeps the first occurrence and prefers runtime packages across components", () => {
  const requests = [
    { devDependencies: ["shared", "test"] },
    { dependencies: ["ui", "shared", "ui"], devDependencies: ["test", "types"] },
  ];
  expect(planDependencies(requests, new Map(), "spec")).toEqual({
    dependencies: ["ui", "shared"],
    devDependencies: ["test", "types"],
  });
});

it("checks explicit versions for installation and only package names for doctor", () => {
  const requests = [{ dependencies: ["@org/ui@2", "react", "clsx@1", "extra"] }];
  const declared = new Map([
    ["@org/ui", "1"],
    ["react", "^19"],
    ["clsx", "1"],
  ]);
  expect(planDependencies(requests, declared, "spec").dependencies).toEqual(["@org/ui@2", "extra"]);
  expect(planDependencies(requests, declared, "name").dependencies).toEqual(["extra"]);
});

it("leaves manager-specific specs intact", () => {
  const requests = [{ dependencies: ["file:../utils", "@org/ui@workspace:*"] }];
  expect(planDependencies(requests, new Map(), "spec").dependencies).toEqual(
    requests[0].dependencies,
  );
});
