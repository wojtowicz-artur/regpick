import { describe, expect, it } from "vitest";
import { externalDependencies, externalId } from "../external.js";
import type { RegistryItem } from "../models/registry.js";

const candidate = { id: "a".repeat(64), registry: "@acme" };
const button: RegistryItem = {
  name: "@acme/button",
  type: "registry:ui",
  sourceMeta: {},
  files: [],
  registryDependencies: ["@shared/icon", "@acme/theme"],
};
const icon: RegistryItem = {
  name: "@shared/icon",
  type: "registry:ui",
  sourceMeta: {},
  files: [
    { type: "registry:ui", path: "ui/icon.tsx", content: "export const icon = 16\n" },
    { type: "registry:lib", path: "lib/icon.ts", content: "export const size = 12\n" },
  ],
  dependencies: ["react@19", "clsx"],
  devDependencies: ["@types/react@19"],
  registryDependencies: ["@acme/theme", "@vendor/base"],
};
const one = (item: RegistryItem) => externalDependencies(candidate, [button, item])[0];
describe("external dependency identity", () => {
  it("uses the qualified name and scopes both IDs to the exact candidate", () => {
    const current = one(icon);
    expect(current).toMatchObject({
      name: "@shared/icon",
      status: "resolved",
      version: null,
      id: externalId(candidate.id, icon.name),
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const [other] = externalDependencies({ ...candidate, id: "b".repeat(64) }, [icon]);
    const namesake = one({ ...icon, name: "@other/icon" });
    for (const result of [other, namesake]) {
      expect(result.id).not.toEqual(current.id);
      if (result.status !== "resolved" || current.status !== "resolved")
        throw Error("Expected resolutions");
      expect(result.revision).not.toEqual(current.revision);
    }
  });
  it("ignores transport, display fields, order of keys, files and dependency lists", () => {
    const copy = {
      ...icon,
      description: "another",
      title: "label",
      sourceMeta: { originalSource: "mirror" },
      files: [...icon.files].reverse().map(({ type, path, content }) => ({ content, type, path })),
      dependencies: [...icon.dependencies!].reverse(),
      registryDependencies: [...icon.registryDependencies!].reverse(),
    };
    expect(one(copy)).toEqual(one(icon));
    expect(externalDependencies(candidate, [icon, button])).toEqual([one(copy)]);
  });
  it("notices changes to each installation input, even without a version bump", () => {
    const before = one(icon);
    const files = icon.files;
    const edits: Partial<RegistryItem>[] = [
      { version: "1.0.0" },
      { type: "registry:component" },
      { dependencies: ["react@18", "clsx"] },
      { devDependencies: [] },
      { registryDependencies: ["@vendor/base"] },
      { files: files.slice(1) },
      ...[
        { content: "export const icon = 18\n" },
        { target: "@ui/changed.tsx" },
        { path: "ui/other.tsx" },
        { type: "registry:lib" },
      ].map((edit) => ({ files: [{ ...files[0], ...edit }, files[1]] })),
    ];
    for (const edit of edits) {
      const after = one({ ...icon, ...edit });
      expect(after.id).toBe(before.id);
      if (before.status !== "resolved" || after.status !== "resolved")
        throw Error("Expected resolutions");
      expect(after.revision).not.toEqual(before.revision);
    }
  });
  it("counts each actual boundary once and skips unused exclusions and candidate items", () => {
    const retained = new Set(["@vendor/base", "@shared/unused", "@acme/theme"]);
    const menu = { ...button, name: "@acme/menu", registryDependencies: ["@vendor/base"] };
    expect(externalDependencies(candidate, [menu, icon, button], retained)).toEqual([
      one(icon),
      { name: "@vendor/base", id: externalId(candidate.id, "@vendor/base"), status: "retained" },
    ]);
    expect(externalDependencies(candidate, [button], new Set(["@shared/icon"]))).toMatchObject([
      { name: "@shared/icon", status: "retained" },
    ]);
  });
});
