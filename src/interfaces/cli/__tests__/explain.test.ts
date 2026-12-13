import { expect, it } from "vitest";
import { componentsSource } from "@/domain/namespaces.js";
import { explainOrigins, registryLabel } from "../explain.js";

it("keeps registry locators and terminal control sequences out of origin labels", () => {
  const source = "https://private.example/catalog?key=secret";
  const label = registryLabel(source, "button");
  expect(label).toMatch(/^registry [a-f0-9]{12}$/);
  expect(registryLabel(componentsSource, "@ui/button")).toBe("@ui");
  const transform = {
    type: "file-transform",
    apiVersion: 1,
    version: "2",
    name: "banner",
    path: "card.ts",
  } as const;
  const text = explainOrigins([
    {
      component: "card",
      source,
      adapter: "plugin",
      version: "3.1",
      changed: true,
      plugins: [
        { type: "source", apiVersion: 1, version: "1\nspoof", name: "\u001b[31mcatalog" },
        { ...transform, changed: false },
        { ...transform, path: "icon.ts", changed: true },
      ],
    },
  ]);
  expect(text).toContain("card@3.1  [plugin, " + label + "]");
  expect(text).toContain("source catalog@1 spoof (API v1)");
  expect(text).toContain("banner@2 (API v1) → card.ts (no change)");
  expect(text).toContain("icon.ts (transformed)");
  expect(text).not.toMatch(/private|secret|\nspoof/);
});
