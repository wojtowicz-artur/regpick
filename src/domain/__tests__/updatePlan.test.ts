import { describe, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { groupBySource, hasFileChanges } from "@/domain/updatePlan.js";

const button = {
  path: "ui/button.tsx",
  hash: computeHash("export const Button = () => <button />;"),
};
const util = { path: "lib/utils.ts", hash: computeHash("export const cn = () => {};") };
const stored = { installedAt: "2024-01-01T00:00:00Z", files: [button, util] };

describe("update plan core", () => {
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
    const groups = groupBySource({
      lockfileVersion: 2,
      components: { button: lock, card: lock, legacy: stored },
    });
    expect(groups).toEqual(new Map([["local.json", ["button", "card"]]]));
  });
});
