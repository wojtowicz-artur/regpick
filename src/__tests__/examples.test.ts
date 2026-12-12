import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import { createRegpick } from "@/config.js";
import { extractDependencies } from "@/domain/packCore.js";

type Example = { name: string; files: { content: string }[] };

it.each([
  "examples/simple-utils-registry/registry.json",
  "examples/complex-ui-registry/registry.json",
  "website/src/data/demo.json",
])("plans the direct imports of each %s item when installed on its own", async (file) => {
  const cwd = path.dirname(path.resolve(file));
  const registry = path.basename(file);
  const client = createRegpick({ cwd, offline: true });
  const { items }: { items: Example[] } = JSON.parse(await readFile(file, "utf8"));
  for (const item of items) {
    // Installing all entries at once can hide a missing declaration when
    // another entry (or one of its peers) provides the same dependency.
    const imported = new Set(item.files.flatMap((file) => extractDependencies(file.content)));
    const plan = await client.plan({ registry, components: [item.name] });
    if (plan.status === "error") throw new Error(plan.error.message);
    expect(plan.packages.dependencies, item.name).toEqual(expect.arrayContaining([...imported]));
    if (imported.has("react"))
      expect(plan.packages.devDependencies, item.name).toContain("@types/react");
  }
});
