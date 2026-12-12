import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import { createRegpick } from "@/config.js";
import { extractDependencies } from "@/domain/packCore.js";

type Example = { name: string; files: { content: string }[] };

it.each(["simple-utils-registry", "complex-ui-registry"])(
  "plans the direct imports of each %s item when installed on its own",
  async (name) => {
    const cwd = path.resolve("examples", name);
    const client = createRegpick({ cwd, offline: true });
    const { items }: { items: Example[] } = JSON.parse(
      await readFile(path.join(cwd, "registry.json"), "utf8"),
    );
    for (const item of items) {
      // Installing all entries at once can hide a missing declaration when
      // another entry (or one of its peers) provides the same dependency.
      const imported = new Set(item.files.flatMap((file) => extractDependencies(file.content)));
      const plan = await client.plan({ registry: "registry.json", components: [item.name] });
      if (plan.status === "error") throw new Error(plan.error.message);
      expect(plan.packages.dependencies, item.name).toEqual(expect.arrayContaining([...imported]));
      if (imported.has("react"))
        expect(plan.packages.devDependencies, item.name).toContain("@types/react");
    }
  },
);
