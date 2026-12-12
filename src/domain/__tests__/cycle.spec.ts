import { Effect } from "effect";
import { expect, test } from "vitest";
import { resolveRegistryDependencies } from "../addPlan.js";

test("cycle loop fails", async () => {
  const baseItem = {
    title: "",
    description: "",
    type: "registry:component",
    dependencies: [],
    devDependencies: [],
    files: [],
    sourceMeta: { type: "directory" as const },
  };

  const itemA = { ...baseItem, name: "A", registryDependencies: ["B"] };
  const itemB = { ...baseItem, name: "B", registryDependencies: ["A"] };

  const result = await Effect.runPromise(
    Effect.result(resolveRegistryDependencies([itemA], [itemA, itemB])),
  );

  expect(result).toMatchObject({
    _tag: "Failure",
    failure: {
      _tag: "RegistryError",
      message: "Cyclic registry dependency detected: A -> B -> A",
    },
  });
});
