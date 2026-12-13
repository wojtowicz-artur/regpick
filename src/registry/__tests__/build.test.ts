import { describe, expect, it } from "vitest";
import type { RegistryFile } from "@/domain/models/registry.js";
import { checkBuild, type BuildEntry } from "@/integrations/shadcn/build.js";

const ui = (
  name: string,
  content = "",
  registryDependencies: string[] = [],
  files?: RegistryFile[],
  dependencies?: string[],
): BuildEntry => ({
  name: "@team/" + name,
  item: {
    name: "@team/" + name,
    type: "registry:ui",
    registryDependencies,
    dependencies,
    sourceMeta: {},
    files: files ?? [{ type: "registry:ui", path: "registry/style/ui/" + name + ".tsx", content }],
  },
});
const check = (...entries: BuildEntry[]) => checkBuild(entries, "@team");

describe("standalone shadcn installations", () => {
  it("reports the owner and only the roots missing its import, even when the catalog contains the file", () => {
    const result = check(
      ui("button"),
      ui("command", "import './dialog'", ["@team/dialog"]),
      ui("dialog", 'import { Button } from "@/registry/style/ui/button"'),
      ui("complete", "", ["@team/dialog", "@team/button"]),
    );
    expect(result.build).toEqual({
      registry: "@team",
      checked: 4,
      total: 4,
      externalImports: [],
      blocked: ["@team/command", "@team/dialog"],
      externalDependencies: [],
    });
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: "missing_import",
        component: "@team/dialog",
        file: "src/components/ui/dialog.tsx",
        specifier: "@/registry/style/ui/button",
        dependency: "@team/button",
        affected: result.build.blocked,
      }),
    ]);
  });

  it("accepts transitive dependencies, index files, explicit targets and TypeScript extension substitution", () => {
    const files: RegistryFile[] = [
      {
        type: "registry:lib",
        path: "data.ts",
        target: "@lib/data/index.ts",
        content: "export type Data = string",
      },
      {
        type: "registry:file",
        path: "panel.ts",
        target: "@ui/nested/panel.ts",
        content: 'import type { Data } from "@/lib/data"',
      },
      { type: "registry:hook", path: "use-panel.ts", content: "export {}" },
    ];
    expect(
      check(
        ui("base", "", [], files),
        ui("middle", "", ["@team/base"]),
        ui(
          "card",
          [
            'export { Panel } from "./nested/panel.js"',
            'type D = import("@/lib/data").Data',
            'const hook=()=>import("#registry/style/hooks/use-panel")',
            'const mod = require("@/components/ui/nested/panel")',
            'import {cn} from "@/lib/utils"',
            'import React from "react"',
            '// import "./comment"',
            "const msg = \"import './text'\"",
          ].join("\n"),
          ["@team/middle"],
        ),
      ).issues,
    ).toEqual([]);
  });

  it.each([
    ['export * from "./button"', "./button"],
    ['const b = import("@/components/ui/button")', "@/components/ui/button"],
    ['const b = require("#/ui/button")', "#/ui/button"],
    ['type T = import("@/ui/button").Button', "@/ui/button"],
    ['import x = require("#registry/style/ui/button")', "#registry/style/ui/button"],
    ['import "@/registry/style/button"', "@/registry/style/button"],
  ])("traces statically known module references in %s", (code, specifier) => {
    expect(check(ui("button"), ui("card", code)).issues).toMatchObject([
      { code: "missing_import", component: "@team/card", dependency: "@team/button", specifier },
    ]);
  });

  it("keeps a bare dependency external to custom registries, even if a local item has the same name", () => {
    const result = check(
      ui("card", 'import "@/components/ui/button"', ["button", "@icons/arrow"]),
      ui("button"),
    );
    expect(result.issues).toEqual([]);
    expect(result.build.externalDependencies).toEqual(["@icons/arrow", "@shadcn/button"]);
    expect(check(ui("card", 'import "./missing"', ["@icons/arrow"])).issues).toMatchObject([
      { code: "missing_import" },
    ]);
  });

  it("does not mistake a namesake in another independent root for a declared external dependency", () => {
    const result = check(ui("card", 'import "./button"'), ui("other", "", ["button"]));
    expect(result.issues).toMatchObject([{ code: "missing_import", component: "@team/card" }]);
    expect(result.issues[0]).not.toHaveProperty("dependency");
  });

  it("does not guess between providers, and checks destinations per installation", () => {
    const files = [{ type: "registry:ui", path: "a/menu.tsx", content: "export {}" }];
    const a = ui("a", "", [], files),
      b = ui("b", "", [], files);
    const result = check(
      a,
      b,
      ui("choice", "import './menu'"),
      ui("both", "", ["@team/a", "@team/b"]),
      ui("one", "import './menu'", ["@team/a"]),
    );
    expect(result.build.blocked).toEqual(["@team/choice", "@team/both"]);
    expect(result.issues).toMatchObject([
      { code: "ambiguous_import" },
      { code: "build_conflict", file: "src/components/ui/menu.tsx" },
    ]);
    expect(result.issues[0]).not.toHaveProperty("dependency");
  });

  it("checks incompatible package versions in the selected closure only", () => {
    const next = ui("next", "", [], undefined, ["react@19"]);
    const prev = ui("prev", "", [], undefined, ["react@18"]);
    expect(check(next, prev).issues).toEqual([]);
    expect(check(next, prev, ui("mixed", "", ["@team/next", "@team/prev"])).issues).toMatchObject([
      { code: "build_conflict", affected: ["@team/mixed"] },
    ]);
    expect(check(ui("bad", "", [], undefined, ["--invalid"])).issues).toMatchObject([
      { code: "invalid_build" },
    ]);
  });

  it("reports missing and cyclic dependencies without cascading import errors", () => {
    const result = check(
      ui("a", "", ["@team/b"]),
      ui("b", "", ["@team/a"]),
      ui("c", 'import "./absent"', ["@team/absent"]),
      ui("d", "", ["@team/c"]),
    );
    expect(result.build.blocked).toHaveLength(4);
    expect(result.issues.filter((i) => i.code === "build_conflict")).toMatchObject([
      {
        component: "@team/a",
        message: "Cyclic registry dependency: @team/a -> @team/b -> @team/a",
        affected: ["@team/a", "@team/b"],
      },
    ]);
    expect(result.issues.filter((i) => i.component === "@team/c")).toMatchObject([
      { code: "invalid_build", dependency: "@team/absent", affected: ["@team/c", "@team/d"] },
    ]);
    expect(result.issues.some((i) => i.code === "missing_import")).toBe(false);
  });

  it("never executes modules or quotes their parse errors", () => {
    const result = check(
      ui("inert", 'throw Error("DO_NOT_RUN")'),
      ui("broken", 'const privateText = "INCOMPLETE'),
    );
    expect(result.build.blocked).toEqual(["@team/broken"]);
    expect(result.issues).toMatchObject([{ code: "invalid_module" }]);
    expect(JSON.stringify(result)).not.toMatch(/DO_NOT_RUN|INCOMPLETE/);
  });
});
