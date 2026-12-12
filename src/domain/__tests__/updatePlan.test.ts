import { Effect } from "effect";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { groupBySource, hasFileChanges, selectUpdateRoots } from "@/domain/updatePlan.js";

const button = {
  path: "ui/button.tsx",
  hash: computeHash("export const Button = () => <button />;"),
};
const util = { path: "lib/utils.ts", hash: computeHash("export const cn = () => {};") };
const stored = { installedAt: "2024-01-01T00:00:00Z", files: [button, util] };

describe("update plan core", () => {
  it.each([
    ["./catalog", "catalog/registry.json"],
    [pathToFileURL(path.resolve("catalog/registry.json")).href, "catalog/registry.json"],
    ["shadcn://button.json", "https://ui.shadcn.com/r/button.json"],
    [
      "https://github.com/acme/ui/blob/main/r/button.json",
      "https://raw.githubusercontent.com/acme/ui/main/r/button.json",
    ],
  ])("matches a configured alias %s to the saved source %s", (alias, source) => {
    const groups = Effect.runSync(
      selectUpdateRoots(
        {
          lockfileVersion: 3,
          components: { legacy: stored, "button#2": { ...stored, name: "button", source } },
        },
        { cwd: process.cwd(), registry: "ui", components: ["button"] },
        { ui: alias },
      ),
    );
    expect(groups).toEqual(new Map([[source, ["button#2"]]]));
  });

  it("compares hashes independently of file order", () => {
    expect(hasFileChanges(stored, [util, button])).toBe(false);
    expect(hasFileChanges(stored, [util, { ...button, hash: computeHash("changed") }])).toBe(true);
  });

  it("detects removed and renamed files", () => {
    expect(hasFileChanges(stored, [button])).toBe(true);
    expect(hasFileChanges(stored, [button, { ...util, path: "lib/helpers.ts" }])).toBe(true);
  });

  it("requires a fresh install for empty or unhashed records", () => {
    expect(hasFileChanges({ ...stored, files: [] }, [button])).toBe(true);
    expect(hasFileChanges({ ...stored, files: [{ path: button.path }] }, [button])).toBe(true);
  });

  it("groups components by their original source, ignoring missing sources", () => {
    const lock = { ...stored, source: "local.json" };
    const groups = groupBySource(
      {
        lockfileVersion: 2,
        components: { button: lock, card: { ...lock, source: "./local.json" }, legacy: stored },
      },
      process.cwd(),
    );
    expect(groups).toEqual(new Map([["local.json", ["button", "card"]]]));
  });
});
