import { Effect } from "effect";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { indexComponents } from "@/domain/componentIndex.js";
import { buildChangeSet, planComponent } from "@/domain/changeSet.js";
import type { ProjectState } from "@/domain/models/state.js";
import { groupBySource, hasFileChanges, selectUpdateRoots } from "@/domain/updatePlan.js";

const button = {
  path: "ui/button.tsx",
  hash: computeHash("export const Button = () => <button />;"),
};
const util = { path: "lib/utils.ts", hash: computeHash("export const cn = () => {};") };
const stored = { name: "legacy", installedAt: "2024-01-01T00:00:00Z", files: [button, util] };

describe("update plan core", () => {
  it("identifies conflicting keys without printing the registry URL", () => {
    const record = {
      ...stored,
      name: "button",
      source: "https://example.test/items?token=private",
    };
    const index = () =>
      indexComponents({ components: { first: record, second: record } }, process.cwd());
    expect(index).toThrow(/Duplicate component identity.*first.*second/);
    expect(index).not.toThrow(/private/);
  });

  it("indexes path aliases and updates the right storage key across registries", () => {
    const cwd = process.cwd();
    const previous: ProjectState = {
      components: {
        button: { ...stored, name: "button", source: "a.json" },
        "button#2": { ...stored, source: "./b.json", name: "button", version: "2" },
        legacy: stored,
      },
    };
    const bySource = indexComponents(previous, cwd);
    expect(bySource("b.json").get("button")?.key).toBe("button#2");
    expect(bySource(path.resolve("a.json")).get("button")?.key).toBe("button");
    expect(bySource("b.json").has("legacy")).toBe(false);
    const item = { name: "button", type: "registry:file", sourceMeta: {}, version: "3", files: [] };
    const change = planComponent(
      "b.json",
      item,
      bySource("b.json").get("button")?.record,
      [],
      [],
      "update",
      false,
    );
    const additional = planComponent("c.json", item, undefined, [], [], "add", false);
    const { next } = buildChangeSet(cwd, previous, [change, additional], "now");
    expect(next.components.button).toBe(previous.components.button);
    expect(next.components["button#2"].version).toBe("3");
    expect(next.components["button#3"].source).toBe("c.json");
    expect(change.previous?.version).toBe("2");
  });

  it.each([
    ["./catalog", "catalog/registry.json"],
    ["./catalog", "catalog\\registry.json"],
    [".\\catalog\\registry.json", "catalog/registry.json"],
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
    const lock = { ...stored, name: "button", source: "local.json" };
    const groups = groupBySource(
      {
        components: {
          button: lock,
          card: { ...lock, name: "card", source: "./local.json" },
          legacy: stored,
        },
      },
      process.cwd(),
    );
    expect(groups).toEqual(new Map([["local.json", ["button", "card"]]]));
  });
});
