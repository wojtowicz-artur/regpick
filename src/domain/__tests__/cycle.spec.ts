import { Effect } from "effect";
import { expect, test } from "vitest";
import { resolveRegistryDependencies } from "../addPlan.js";
import { installedGraph, registryGraph } from "../registryGraph.js";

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

test("resolves long chains without overflowing the call stack", () => {
  const items = Array.from({ length: 15000 }, (_, index) => ({
    name: String(index),
    registryDependencies: index ? [String(index - 1)] : [],
  }));
  const result = registryGraph([items.at(-1)!], items);
  expect(result.ordered).toHaveLength(items.length);
  expect(result.ordered[0]).toBe(items[0]);
  expect(result.ordered.at(-1)).toBe(items.at(-1));
  expect(result.cycle).toBeUndefined();
  expect(result.missing).toEqual([]);
});

test("resolves normalized sources independently even when names and lockfile keys differ", () => {
  const item = { files: [], installedAt: "" };
  const graph = installedGraph(process.cwd(), {
    components: {
      button: { ...item, name: "button", source: "./ui.json", registryDependencies: ["label"] },
      label: { ...item, name: "label", source: "other.json", registryDependencies: ["button"] },
      "label#2": { ...item, source: "ui.json", name: "label" },
    },
  });
  expect(graph.cycles).toEqual([]);
  expect(graph.missing).toEqual([
    { component: { name: "label", source: "other.json" }, dependency: "button" },
  ]);
  expect(graph.required.map(({ name }) => name)).toEqual(["label", "button", "label"]);
});

test("isolates unknown dependency lists by registry and by reachability", () => {
  const stored = { name: "unrelated", files: [], installedAt: "before", source: "./ui.json" };
  const previous = {
    components: {
      label: { ...stored, name: "label", source: "other.json", registryDependencies: [] },
      "label#2": { ...stored, name: "label" },
      unrelated: stored,
      "legacy#2": { files: [], installedAt: "before", name: "label" },
    },
  };
  const proposed = {
    components: {
      ...previous.components,
      button: { ...stored, name: "button", source: "ui.json", registryDependencies: ["label"] },
    },
  };
  const graph = installedGraph(process.cwd(), proposed, previous);
  expect(graph.unverified).toEqual([{ name: "label", source: "./ui.json" }]);
  expect(graph.unresolved).toEqual(["label"]);
  expect(graph.missing).toEqual([]);
});
