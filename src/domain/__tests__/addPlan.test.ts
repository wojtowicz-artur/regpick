import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildInstallPlan,
  excludeSkippedWrites,
  resolveOverwritePolicy,
  resolveRegistryDependencies,
} from "@/domain/addPlan.js";
import { buildChangeSet, planComponent } from "@/domain/changeSet.js";
import { planDependencies } from "@/domain/dependencies.js";
import type {
  RegpickLockfile,
  RegistryItem,
  ResolvedRegpickConfig,
} from "@/domain/models/index.js";

const config: ResolvedRegpickConfig = {
  resolve: {
    aliases: {},
    targets: {
      "registry:icon": "src/components/ui/icons",
      "registry:file": "src/components/ui",
    },
  },
  registry: {
    sources: {},
    preferManifestTarget: false,
  },
  install: {
    overwritePolicy: "prompt",
    packageManager: "auto",
    allowOutsideProject: false,
  },
  plugins: [],
};

const items: RegistryItem[] = [
  {
    name: "check",
    title: "Check",
    description: "",
    type: "registry:icon",
    dependencies: ["react"],
    devDependencies: ["@types/react"],
    registryDependencies: [],
    files: [{ type: "registry:file", path: "icons/check.tsx" }],
    sourceMeta: { type: "directory", pluginState: { baseDir: "/registry" } },
  },
  {
    name: "calendar",
    title: "Calendar",
    description: "",
    type: "registry:icon",
    dependencies: ["react", "clsx"],
    devDependencies: [],
    registryDependencies: [],
    files: [{ type: "registry:file", path: "icons/calendar.tsx" }],
    sourceMeta: { type: "directory", pluginState: { baseDir: "/registry" } },
  },
];

function plannedPackages(selected: RegistryItem[]) {
  const requests = selected.map(
    (item) => planComponent("registry.json", item, undefined, [], [], "add", false).packages,
  );
  return planDependencies(selected, new Map(), { check: selected, install: requests }).packages;
}

describe("add plan core", () => {
  it("builds deduplicated dependency plan", () => {
    expect(plannedPackages(items)).toEqual({
      dependencies: ["react", "clsx"],
      devDependencies: ["@types/react"],
    });
  });

  it("omits skipped items and their exclusive dependencies", () => {
    const plan = Effect.runSync(buildInstallPlan(items, "/tmp/project", config));
    const approved = Effect.runSync(
      excludeSkippedWrites(plan, [plan.plannedWrites[1]], { roots: items, installed: new Map() }),
    );
    expect(approved.plannedWrites).toEqual([plan.plannedWrites[0]]);
    expect(approved.selectedItems).toEqual([items[0]]);
    expect(plannedPackages(approved.selectedItems).dependencies).toEqual(["react"]);
    expect(plan.selectedItems).toHaveLength(2);
  });

  it("preserves an explicit skip policy unless --overwrite is set", () => {
    expect(resolveOverwritePolicy({ yes: true }, "skip")).toBe("skip");
    expect(resolveOverwritePolicy({ yes: true }, "prompt")).toBe("overwrite");
    expect(resolveOverwritePolicy({ overwrite: true }, "skip")).toBe("overwrite");
    expect(resolveOverwritePolicy({}, "prompt")).toBe("prompt");
  });

  describe("resolveRegistryDependencies", () => {
    it("resolves all registry dependencies", async () => {
      const itemWithDeps: RegistryItem = {
        name: "button",
        title: "Button",
        description: "",
        type: "registry:component",
        dependencies: [],
        devDependencies: [],
        registryDependencies: ["icon", "utils"],
        files: [],
        sourceMeta: {
          type: "directory",
          pluginState: { baseDir: "/registry" },
        },
      };
      const iconItem: RegistryItem = {
        ...itemWithDeps,
        name: "icon",
        registryDependencies: [],
      };
      const utilsItem: RegistryItem = {
        ...itemWithDeps,
        name: "utils",
        registryDependencies: [],
      };

      const allItems = [itemWithDeps, iconItem, utilsItem];
      const { resolvedItems, missingDependencies } = await Effect.runPromise(
        resolveRegistryDependencies([itemWithDeps], allItems),
      );

      expect(missingDependencies).toHaveLength(0);
      expect(resolvedItems).toHaveLength(3);
      expect(resolvedItems.map((i) => i.name)).toEqual(
        expect.arrayContaining(["button", "icon", "utils"]),
      );
    });

    it("returns missing dependencies", async () => {
      const itemWithDeps: RegistryItem = {
        name: "button",
        title: "Button",
        description: "",
        type: "registry:component",
        dependencies: [],
        devDependencies: [],
        registryDependencies: ["icon", "utils"],
        files: [],
        sourceMeta: {
          type: "directory",
          pluginState: { baseDir: "/registry" },
        },
      };

      const allItems = [itemWithDeps];
      const { resolvedItems, missingDependencies } = await Effect.runPromise(
        resolveRegistryDependencies([itemWithDeps], allItems),
      );

      expect(missingDependencies).toHaveLength(2);
      expect(missingDependencies).toEqual(expect.arrayContaining(["icon", "utils"]));
      expect(resolvedItems).toHaveLength(1);
      expect(resolvedItems[0].name).toBe("button");
    });

    it("handles diamond dependencies efficiently (no false cycles)", async () => {
      // D is the base component
      const itemD: RegistryItem = {
        name: "D",
        title: "D",
        description: "",
        type: "registry:component",
        dependencies: [],
        devDependencies: [],
        registryDependencies: [],
        files: [],
        sourceMeta: {
          type: "directory",
          pluginState: { baseDir: "/registry" },
        },
      };

      // B and C both depend on D
      const itemB: RegistryItem = {
        ...itemD,
        name: "B",
        registryDependencies: ["D"],
      };
      const itemC: RegistryItem = {
        ...itemD,
        name: "C",
        registryDependencies: ["D"],
      };

      // A depends on both B and C
      const itemA: RegistryItem = {
        ...itemD,
        name: "A",
        registryDependencies: ["B", "C"],
      };

      const allItems = [itemA, itemB, itemC, itemD];

      const { resolvedItems, missingDependencies } = await Effect.runPromise(
        resolveRegistryDependencies([itemA], allItems),
      );

      expect(missingDependencies).toHaveLength(0);
      expect(resolvedItems).toHaveLength(4);
      expect(resolvedItems.map((i) => i.name)).toEqual(
        expect.arrayContaining(["A", "B", "C", "D"]),
      );
    });

    it("handles deep/wide trees simulating larger loads without overflowing", async () => {
      const allItems: RegistryItem[] = [];
      const dependencies: string[] = [];

      // Create 100 middle components, all depending on a single base component
      const baseItem: RegistryItem = {
        name: "base",
        title: "Base",
        description: "",
        type: "registry:component",
        dependencies: [],
        devDependencies: [],
        registryDependencies: [],
        files: [],
        sourceMeta: {
          type: "directory",
          pluginState: { baseDir: "/registry" },
        },
      };
      allItems.push(baseItem);

      for (let i = 0; i < 100; i++) {
        const name = `mid-${i}`;
        dependencies.push(name);
        allItems.push({
          ...baseItem,
          name,
          registryDependencies: ["base"],
        });
      }

      // Root component depending on all 100 middle components
      const rootItem: RegistryItem = {
        ...baseItem,
        name: "root",
        registryDependencies: dependencies,
      };
      allItems.push(rootItem);

      // Effect runner shouldn't crash or take overly long
      const { resolvedItems, missingDependencies } = await Effect.runPromise(
        resolveRegistryDependencies([rootItem], allItems),
      );

      expect(missingDependencies).toHaveLength(0);
      expect(resolvedItems).toHaveLength(102); // 1 root + 100 mid + 1 base
    });
  });
});

describe("partial installs", () => {
  it("preserves previous hashes of skipped files and ignores untracked local files", () => {
    const item = {
      ...items[0],
      files: [{ path: "tracked.ts" }, { path: "local.ts" }, { path: "new.ts" }],
    };
    const plan = Effect.runSync(buildInstallPlan([item], "/tmp/project", config));
    const [tracked, local, added] = plan.plannedWrites;
    const skipped = [tracked, local];

    const previousFile = { path: tracked.relativeTarget, hash: "original" };
    const newFile = { path: added.relativeTarget, hash: "new" };
    const previous: RegpickLockfile = {
      lockfileVersion: 2,
      components: {
        check: { source: "registry.json", files: [previousFile], installedAt: "before" },
      },
    };
    const change = planComponent(
      "registry.json",
      item,
      previous.components.check,
      [
        {
          ...newFile,
          id: added.absoluteTarget,
          content: "example",
          before: { hash: null, resolved: added.absoluteTarget },
        },
      ],
      skipped.map((file) => file.relativeTarget),
      "add",
      false,
    );
    const { next: lock } = buildChangeSet("/tmp/project", previous, [change], "after");
    expect(lock.components.check.skippedPaths).toEqual([local.relativeTarget]);
    expect(lock.components.check.files).toEqual([newFile, previousFile]);
    expect(previous.components.check.files).toEqual([previousFile]);
    expect(previous.components.check.installedAt).toBe("before");
  });
});
