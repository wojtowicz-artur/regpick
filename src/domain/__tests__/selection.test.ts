import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { selectItemsFromFlags } from "@/domain/selection.js";
import type { RegistryItem } from "@/domain/models/index.js";

const items: RegistryItem[] = [
  {
    name: "check",
    title: "Check",
    description: "Check icon",
    type: "registry:icon",
    dependencies: [],
    devDependencies: [],
    registryDependencies: [],
    files: [{ type: "registry:file", path: "icons/check.tsx" }],
    sourceMeta: { type: "directory" },
  },
  {
    name: "calendar",
    title: "Calendar",
    description: "Calendar icon",
    type: "registry:icon",
    dependencies: [],
    devDependencies: [],
    registryDependencies: [],
    files: [{ type: "registry:file", path: "icons/calendar.tsx" }],
    sourceMeta: { type: "directory" },
  },
];

describe("selection core", () => {
  it("requires exact component names even when a prefix or description matches", () => {
    const result = Effect.runSync(
      Effect.result(selectItemsFromFlags(items, { components: ["cal", "icon"] })),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { message: "Unknown components: cal, icon" },
    });
  });

  it("selects all when --all is set", () => {
    expect(Effect.runSync(selectItemsFromFlags(items, { all: true }))).toEqual(items);
  });

  it("rejects partial matches so a typo cannot install a subset", () => {
    const result = Effect.runSync(
      Effect.result(selectItemsFromFlags(items, { components: ["check", "missing"] })),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { message: "Unknown components: missing" },
    });
  });

  it("selects explicit items", () => {
    const result = Effect.runSync(selectItemsFromFlags(items, { components: ["check"] }));
    expect(result?.map((item) => item.name)).toEqual(["check"]);
  });
});
