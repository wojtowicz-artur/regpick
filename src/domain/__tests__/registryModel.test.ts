import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { itemReference, normalizeItem } from "@/domain/registryModel.js";

describe("registry model core", () => {
  it("normalizes inline items from registry.json", () => {
    const payload = {
      items: [
        {
          name: "check",
          type: "registry:icon",
          files: [{ path: "icons/check.tsx", type: "registry:file" }],
        },
        { name: "external", url: "./external-item.json" },
      ],
    };

    const normalized = Effect.runSync(
      normalizeItem(payload.items[0], {
        type: "file",
        pluginState: { baseDir: "/registry" },
      }),
    );
    expect(itemReference(payload.items[0])).toBeUndefined();
    expect(normalized.name).toBe("check");
  });

  it("extracts item references from registry.json entries", () => {
    const payload = {
      items: [
        { name: "a", url: "./a.json" },
        { name: "b", href: "./b.json" },
        { name: "c", path: "./c.json" },
      ],
    };
    expect(payload.items.map(itemReference)).toEqual(["./a.json", "./b.json", "./c.json"]);
  });
});
