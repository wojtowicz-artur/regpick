import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { resolveOutputPathFromPolicy } from "@/domain/pathPolicy.js";
import type { RegistryItem, ResolvedRegpickConfig } from "@/domain/models/index.js";

const baseConfig: ResolvedRegpickConfig = {
  registry: {
    sources: {},
    preferManifestTarget: true,
  },
  resolve: {
    aliases: {},
    targets: {
      "registry:icon": "src/components/ui/icons",
      "registry:file": "src/components/ui",
    },
  },
  install: {
    overwritePolicy: "prompt",
    packageManager: "auto",
    allowOutsideProject: false,
  },
  plugins: [],
};

const item: RegistryItem = {
  name: "check",
  title: "Check",
  description: "",
  type: "registry:icon",
  dependencies: [],
  devDependencies: [],
  registryDependencies: [],
  files: [
    {
      type: "registry:file",
      path: "icons/check.tsx",
      target: "src/custom/check.tsx",
    },
  ],
  sourceMeta: { type: "directory", pluginState: { baseDir: "/registry" } },
};

describe("path policy core", () => {
  it("prefers manifest target by default", () => {
    const outputRes = Effect.runSync(
      resolveOutputPathFromPolicy(item, item.files[0], "/tmp/project", baseConfig),
    );
    expect(outputRes.relativeTarget).toBe("src/custom/check.tsx");
  });

  it("uses mapped type target when preferManifestTarget is false", () => {
    const outputRes = Effect.runSync(
      resolveOutputPathFromPolicy(item, item.files[0], "/tmp/project", {
        ...baseConfig,
        registry: {
          ...baseConfig.registry,
          sources: baseConfig.registry?.sources || {},
          preferManifestTarget: false,
        },
      }),
    );
    expect(outputRes.relativeTarget).toBe("src/components/ui/check.tsx");
  });

  it("blocks writes outside project root", () => {
    expect(() =>
      Effect.runSync(
        resolveOutputPathFromPolicy(
          item,
          { ...item.files[0], target: "../outside/check.tsx" },
          "/tmp/project",
          baseConfig,
        ),
      ),
    ).toThrowError(/Refusing to write outside project/);
  });

  it.each(["icons\\check.tsx", "..\\..\\..\\check.tsx", "icons/nested\\check.tsx"])(
    "uses only the filename of %s under the mapped directory on every platform",
    (source) => {
      const target = Effect.runSync(
        resolveOutputPathFromPolicy(item, { path: source }, "/tmp/project", baseConfig),
      );
      expect(target.relativeTarget).toBe("src/components/ui/icons/check.tsx");
    },
  );

  it.each([".", "..", "icons/..", "icons\\."])(
    "refuses a directory as a filename: %s",
    (source) => {
      expect(() =>
        Effect.runSync(
          resolveOutputPathFromPolicy(item, { path: source }, "/tmp/project", baseConfig),
        ),
      ).toThrow(/Missing output filename/);
    },
  );

  it("only uses explicitly configured target types", () => {
    const target = Effect.runSync(
      resolveOutputPathFromPolicy(
        item,
        { type: "toString", path: "icons/check.tsx" },
        "/tmp/project",
        baseConfig,
      ),
    );
    expect(target.relativeTarget).toBe("src/check.tsx");
  });

  it("applies path resolvers over built-in targets", () => {
    const configWithResolvers: ResolvedRegpickConfig = {
      ...baseConfig,
      plugins: [
        {
          type: "path-resolver",
          name: "test-resolver",
          resolve: (file, _item, defaultPath) => {
            if (file.path?.endsWith(".test.tsx")) return `tests/${defaultPath}`;
            return undefined;
          },
        },
      ],
    };

    const testFile = {
      ...item.files[0],
      path: "icons/check.test.tsx",
      target: "src/custom/check.test.tsx",
    };

    const outputRes = Effect.runSync(
      resolveOutputPathFromPolicy(item, testFile, "/tmp/project", configWithResolvers),
    );
    expect(outputRes.relativeTarget).toBe("tests/src/custom/check.test.tsx");
  });

  it("applies path resolvers to items without explicit targets", () => {
    const configWithResolvers: ResolvedRegpickConfig = {
      ...baseConfig,
      plugins: [
        {
          type: "path-resolver",
          name: "test-resolver-2",
          resolve: (file) => {
            if (file.path?.endsWith(".css")) return "styles/theme.css";
            return null;
          },
        },
      ],
    };

    const cssFile = {
      type: "registry:style" as const,
      path: "styles/test.css",
    };

    const outputRes = Effect.runSync(
      resolveOutputPathFromPolicy(item, cssFile, "/tmp/project", configWithResolvers),
    );
    expect(outputRes.relativeTarget).toBe("styles/theme.css");
  });
});

it("normalizes Windows targets before computing both the write path and lockfile path", () => {
  const target = Effect.runSync(
    resolveOutputPathFromPolicy(
      item,
      { path: "check.ts", target: "src\\ui\\check.ts" },
      "/tmp/project",
      baseConfig,
    ),
  );
  expect(target.relativeTarget).toBe("src/ui/check.ts");
  expect(target.absoluteTarget.replaceAll("\\", "/")).toMatch(/project\/src\/ui\/check.ts$/);
});
