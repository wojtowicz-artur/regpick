import { expect, it } from "vitest";
import { cssKey, indexResources, type Resource } from "../resources.js";
import type { ComponentLockItem, CssVariable, RegpickLockfile } from "../models/state.js";
import { planPackageResources } from "@/engine/resourcePlan.js";
import { groupMembers } from "@/engine/members.js";

const variable: CssVariable = {
  path: "theme.css",
  selector: ":root",
  name: "--gap",
  value: "1rem",
  managed: true,
};
const component = (input: Partial<ComponentLockItem> = {}): ComponentLockItem => ({
  installedAt: "",
  files: [],
  name: "button",
  source: "a.json",
  ...input,
});
const state = (components: RegpickLockfile["components"]): RegpickLockfile => ({
  lockfileVersion: 4,
  components,
});
const keys = (resource: Resource) => ({
  previous: resource.previous.map((c) => c.owner),
  next: resource.next.map((c) => c.owner),
  affected: resource.affected,
});

it("indexes all three identities with original storage keys across selective updates", () => {
  const retained = component({
    source: "b.json",
    cssVariables: [variable],
    dependencies: ["kit@^1"],
  });
  const old = component({
    files: [{ path: "kit", hash: "old" }],
    cssVariables: [variable],
    dependencies: ["kit@1"],
  });
  const changed = component({ files: [{ path: "kit", hash: "new" }], devDependencies: ["kit@^2"] });
  const previous = state({ button: old, "button#2": retained });
  const next = state({ button: changed, "button#2": retained });
  const resources = indexResources(previous, next);
  const file = resources.files.get("kit")!;
  expect(file.kind).toBe("file");
  expect(file.previous[0].file.hash).toBe("old");
  expect(file.next[0].file.hash).toBe("new");
  expect(keys(file)).toEqual({ previous: ["button"], next: ["button"], affected: true });
  const css = resources.variables.get(cssKey(variable))!;
  expect(keys(css)).toEqual({
    previous: ["button", "button#2"],
    next: ["button#2"],
    affected: true,
  });
  const pkg = resources.packages.get("kit")!;
  expect(keys(pkg)).toEqual({
    previous: ["button", "button#2"],
    next: ["button#2", "button"],
    affected: true,
  });
  expect(planPackageResources(resources.packages, new Map()).conflicts[0].requirements).toEqual([
    { component: "button", source: "b.json", version: "^1" },
    { component: "button", source: "a.json", version: "^2" },
  ]);
  expect(previous.components.button).toBe(old);
  expect(next.components["button#2"]).toBe(retained);
});

it("retains untouched owners for conflicts without scheduling CSS reads", () => {
  const stable = component({ cssVariables: [variable], dependencies: ["unchanged@1"] });
  const before = state({ button: stable });
  const next = state({
    button: stable,
    other: component({ name: "other", dependencies: ["new@2"] }),
  });
  const resources = indexResources(before, next);
  expect(groupMembers(resources.variables.values()).size).toBe(0);
  expect(resources.packages.get("unchanged")!.affected).toBe(false);
  expect(
    planPackageResources(resources.packages, new Map([["unchanged", "3"]]), {
      check: [next.components.other],
      install: [{ dependencies: ["new@2"], devDependencies: [] }],
    }),
  ).toMatchObject({ packages: { dependencies: ["new@2"] }, conflicts: [] });
  expect(groupMembers(indexResources(next, next).variables.values()).size).toBe(1);
});

it("preserves package order, constraints and scope changes without prescribing removals", () => {
  const previous = state({
    button: component({ dependencies: ["retired@1", "moved@1", "first@1"] }),
  });
  const next = state({
    button: component({
      dependencies: ["second@2", "first@1", "first@1"],
      devDependencies: ["moved@1", "second@^2"],
    }),
  });
  const { packages } = indexResources(previous, next);
  expect(keys(packages.get("retired")!)).toEqual({
    previous: ["button"],
    next: [],
    affected: true,
  });
  expect(packages.get("moved")!.previous[0].section).toBe("dependencies");
  expect(packages.get("moved")!.next[0].section).toBe("devDependencies");
  expect(packages.get("first")!.next).toHaveLength(1);
  expect(packages.get("second")!.next).toHaveLength(2);
  expect(planPackageResources(packages, new Map()).packages).toEqual({
    dependencies: ["second@2", "first@1"],
    devDependencies: ["moved@1"],
  });
  expect(
    planPackageResources(indexResources(previous, state({})).packages, new Map()).packages,
  ).toEqual({ dependencies: [], devDependencies: [] });
});

it("distinguishes selectors and files and rejects duplicate claims within a component", () => {
  const dark = { ...variable, selector: ".dark" as const };
  const elsewhere = { ...variable, path: "nested/theme.css" };
  const snapshot = state({ button: component({ cssVariables: [variable, dark, elsewhere] }) });
  const resources = indexResources(snapshot, snapshot);
  expect(resources.variables.size).toBe(3);
  expect(groupMembers(resources.variables.values()).get("theme.css")).toHaveLength(2);
  const duplicate = state({ button: component({ cssVariables: [variable, variable] }) });
  expect(() => groupMembers(indexResources(snapshot, duplicate).variables.values())).toThrow(
    /Duplicate cssVars/,
  );
});
