import { Range, satisfies } from "semver";
import { expect, it } from "vitest";
import { planDependencies } from "@/engine/resourcePlan.js";
import { intersectRanges } from "../versionRanges.js";

it("keeps the first occurrence and prefers runtime packages across components", () => {
  const requests = [
    { name: "button", devDependencies: ["shared@^2", "test"] },
    { name: "dialog", dependencies: ["ui", "shared", "ui"], devDependencies: ["test", "types"] },
  ];
  expect(planDependencies(requests, new Map()).packages).toEqual({
    dependencies: ["ui", "shared@^2"],
    devDependencies: ["test", "types"],
  });
});

it("distinguishes missing and incompatible versions and reports all contributing components", () => {
  const requests = [
    { name: "button", dependencies: ["@org/ui@1", "react", "clsx@1", "extra"] },
    { name: "dialog", source: "ui", devDependencies: ["@org/ui@^2.1"] },
  ];
  const declared = new Map([
    ["@org/ui", "^1.3.0"],
    ["react", "^19"],
    ["clsx", "1.2.3"],
  ]);
  const result = planDependencies(requests, declared);
  expect(result.packages).toEqual({ dependencies: ["extra"], devDependencies: [] });
  expect(result.conflicts).toEqual([
    {
      package: "@org/ui",
      declared: "^1.3.0",
      reason: "incompatible",
      requirements: [
        { component: "button", version: "1" },
        { component: "dialog", source: "ui", version: "^2.1" },
      ],
    },
  ]);
});

it("checks new requests against retained components without installing unrelated packages", () => {
  const installed = { name: "button", dependencies: ["react@18", "old"] };
  const incoming = { name: "dialog", dependencies: ["react@19"], devDependencies: [] };
  const result = planDependencies([installed, incoming], new Map(), {
    check: [incoming],
    install: [incoming],
  });
  expect(result.conflicts).toMatchObject([{ package: "react", reason: "incompatible" }]);
  expect(result.packages.dependencies).toEqual([]);
});

it("rechecks affected requirements without reinstalling old packages or blocking unrelated work", () => {
  const button = { name: "button", dependencies: ["react@18", "not-requested"] };
  const legacy = { name: "legacy", dependencies: ["other@1"] };
  const declarations = new Map([
    ["react", "19"],
    ["other", "2"],
  ]);
  const result = planDependencies([button, legacy], declarations, { check: [button], install: [] });
  expect(result.conflicts.map(({ package: name }) => name)).toEqual(["react"]);
  expect(result.packages.dependencies).toEqual([]);
});

it("plans one common version per name without widening any requested range", () => {
  const result = planDependencies(
    [
      { name: "button", dependencies: ["react@^18 || ^19", "clsx@^2", "ui@>=1 <4"] },
      { name: "dialog", dependencies: ["react@~18.3", "clsx@2.1.1", "ui@>=2 <5"] },
    ],
    new Map(),
  );
  expect(result.packages.dependencies).toEqual([
    "react@~18.3",
    "clsx@2.1.1",
    "ui@>=2.0.0 <4.0.0-0",
  ]);
  expect(result.conflicts).toEqual([]);
});

it.each(
  [
    ["1 || 2", "2 || 3", "1 || 3"],
    ["^1", ">=2.0.0"],
    [">1.0.0 <1.0.1"],
    ["^1.0.0", "1.2.3-beta.1"],
    ["*", ">=1.2.0-alpha <1.2.0"],
    [">=1.2.0-alpha <1.2.0", "<1.2.0-beta", ">1.2.0-beta"],
  ].map((ranges) => ({ ranges })),
)("rejects unsatisfiable ranges $ranges", ({ ranges }) => {
  expect(intersectRanges(ranges.map((r) => new Range(r)))).toBeUndefined();
});

it("preserves npm prerelease rules when combining unions, open bounds and wildcards", () => {
  const ranges = [
    "*",
    "^1",
    "1.2 - 1.3",
    "<1.2.0",
    ">=1.2.0-alpha",
    ">1.1.9 <1.1.10-beta",
    ">=1.2.0-alpha <1.2.0 || ^2",
    "<1.2.0-beta",
    "1.2.0-alpha",
    "~1.2.0-beta",
    "1 || 3",
  ];
  const samples = [
    "0.0.0",
    "1.1.9",
    "1.1.10-0",
    "1.1.10-alpha",
    "1.2.0-0",
    "1.2.0-alpha",
    "1.2.0-alpha.1",
    "1.2.0-beta",
    "1.2.0",
    "1.2.1",
    "1.3.0",
    "1.4.0",
    "2.0.0",
    "3.0.0",
  ];
  for (const a of ranges)
    for (const b of ranges) {
      const common = intersectRanges([new Range(a), new Range(b)]);
      expect(
        samples.filter((v) => common && satisfies(v, common)),
        `${a} ∩ ${b}`,
      ).toEqual(samples.filter((v) => satisfies(v, a) && satisfies(v, b)));
    }
});

it("leaves manager-specific specs intact and preserves existing links", () => {
  const dependencies = [
    "file:../utils",
    "@org/ui@workspace:*",
    "git+ssh://git@host/repo.git",
    "some@npm:@org/pkg@1",
    "local@file:./a folder",
    "next@canary",
    "org/name#abc",
  ];
  const requests = [{ name: "button", dependencies }];
  expect(planDependencies(requests, new Map()).packages.dependencies).toEqual(dependencies);
  const versions = new Map([
    ["@org/ui", "workspace:*"],
    ["local", "file:./a folder"],
  ]);
  expect(planDependencies(requests, versions).packages.dependencies).toEqual(
    dependencies.filter((spec) => !spec.startsWith("@org/ui") && !spec.startsWith("local@")),
  );
  const linked = planDependencies([{ name: "button", dependencies: ["@org/ui@1"] }], versions);
  expect(linked.packages.dependencies).toEqual([]);
  expect(linked.conflicts).toEqual([]);
  expect(linked.unverified).toMatchObject([{ package: "@org/ui", declared: "workspace:*" }]);
});

it("does not pass two competing opaque sources to a package manager", () => {
  const result = planDependencies(
    [{ name: "button", dependencies: ["pkg@file:a", "pkg@file:b"] }],
    new Map(),
  );
  expect(result.conflicts).toMatchObject([{ package: "pkg", reason: "ambiguous" }]);
  expect(result.packages.dependencies).toEqual([]);
});

it("treats a trailing @ like a bare name for both simple and scoped packages", () => {
  const requests = [
    { name: "button", dependencies: ["react@", "@org/ui@", "test@"] },
    { name: "card", devDependencies: ["react@19", "@org/ui@1", "test"] },
  ];
  expect(planDependencies(requests, new Map()).packages).toEqual({
    dependencies: ["react@19", "@org/ui@1", "test"],
    devDependencies: [],
  });
  const declared = new Map([
    ["react", "18"],
    ["@org/ui", "^1"],
    ["test", "1.0.0"],
  ]);
  const plan = planDependencies(requests, declared);
  expect(plan.packages.dependencies).toEqual([]);
  expect(plan.conflicts).toMatchObject([
    {
      package: "react",
      requirements: [{ component: "button" }, { component: "card", version: "19" }],
    },
  ]);
});

it("recognizes standalone sources saved under their actual package names", () => {
  const specs = [
    "file:./ui",
    "../my kit",
    "git+ssh://git@host/repo.git#one",
    "https://example.test/lib.tgz",
    "org/project#pin",
  ];
  const declared = new Map([
    ["@org/ui", "file:ui"],
    ["kit", "file:../my kit"],
    ["repo", specs[2]],
    ["lib", specs[3]],
    ["project", specs[4]],
  ]);
  const components = [{ name: "button", dependencies: specs }];
  expect(planDependencies(components, new Map()).packages.dependencies).toEqual(specs);
  expect(planDependencies(components, declared).packages.dependencies).toEqual([]);
  const different = [
    "file:./ui-extra",
    "alias@file:./ui",
    "git+ssh://git@host/repo.git#two",
    "org/project#other",
  ];
  expect(
    planDependencies([{ name: "card", dependencies: different }], declared).packages.dependencies,
  ).toEqual(different);
});
