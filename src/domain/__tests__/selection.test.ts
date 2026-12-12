import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  filterItemsByQuery,
  parseSelectedNames,
  selectItemsFromFlags,
} from "@/domain/selection.js";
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
    sourceMeta: { type: "directory", pluginState: { baseDir: "/registry" } },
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
    sourceMeta: { type: "directory", pluginState: { baseDir: "/registry" } },
  },
];

describe("selection core", () => {
  it("parses --select values", () => {
    expect(parseSelectedNames("check,calendar")).toEqual(["check", "calendar"]);
  });

  it("filters by query against name/title/description", () => {
    expect(filterItemsByQuery(items, "cal")).toHaveLength(1);
    expect(filterItemsByQuery(items, "icon")).toHaveLength(2);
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
