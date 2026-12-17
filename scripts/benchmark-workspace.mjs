import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";

// A nested workspace consumer. Use the checkout's compiler without a network install.
export async function benchmarkWorkspace(root, size, measure, pnpm) {
  const app = path.join(root, "apps", "store");
  const write = (file, value) =>
    writeFile(path.join(app, file), typeof value === "string" ? value : JSON.stringify(value));
  await mkdir(path.join(app, "src"), { recursive: true });
  await mkdir(path.join(app, ".regpick/bases"), { recursive: true });
  await write("package.json", {
    name: "store",
    private: true,
    ...(pnpm && { dependencies: { "@bench/theme": "workspace:*" } }),
  });
  if (pnpm) {
    await writeFile(
      path.join(root, "pnpm-workspace.yaml"),
      "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    );
    await writeFile(path.join(root, "package.json"), '{"private":true}');
    const theme = path.join(root, "packages/theme");
    await mkdir(theme, { recursive: true });
    await writeFile(
      path.join(theme, "package.json"),
      JSON.stringify({ name: "@bench/theme", version: "1.0.0", types: "index.d.ts" }),
    );
    await writeFile(path.join(theme, "index.d.ts"), 'export type Expected = ["local", 12];\n');
    // Both changes must reach the compiler overlay, even across a workspace link.
    await write(
      "src/consumer.ts",
      'import type { Expected } from "@bench/theme";\nimport { label, size } from "./item0";\nexport const actual: Expected = [label, size];\n',
    );
    await execa("pnpm", ["install", "--offline", "--ignore-scripts"], {
      cwd: root,
      env: { CI: "true" },
      timeout: 60000,
    });
  }
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(
    path.resolve("node_modules/typescript"),
    path.join(root, "node_modules/typescript"),
    "junction",
  );

  await write("tsconfig.json", {
    compilerOptions: {
      strict: true,
      types: [],
      ...(pnpm && { module: "NodeNext" }),
      target: "ES2022",
      skipLibCheck: true,
    },
    include: ["src"],
  });
  const catalogs = [[], []];
  const components = {};
  const original = 'export const label = "initial";\n\nexport const size = 8;\n';
  const hash = createHash("sha256").update(original).digest("hex");
  await write(".regpick/bases/" + hash, original);
  let edits = 0;
  for (let i = 0; i < size; i++) {
    const name = "item" + i;
    const file = "src/" + name + ".ts";
    const local = i % 10 === 0;
    if (local) edits++;
    await write(file, local ? original.replace("initial", "local") : original);
    const source = "catalog" + (i % 2) + ".json";
    components[name] = {
      name,
      source,
      installedAt: "before",
      registryDependencies: [],
      portableBases: true,
      files: [{ path: file, hash }],
    };
    catalogs[i % 2].push({
      name,
      files: [{ path: file, target: file, content: original.replace("8;", "12;") }],
    });
  }
  for (const [i, items] of catalogs.entries()) await write("catalog" + i + ".json", { items });
  const lock = JSON.stringify({ lockfileVersion: 5, components });
  await write("regpick.lock.json", lock);
  const verify = (output) => {
    assert.equal(output.scope.registries, Math.min(size, 2));
    assert.equal(
      output.components.filter((c) => c.files.details[0].action === "merge").length,
      edits,
    );
    assert.ok(output.components.every((c) => c.files.conflicts === 0));
    assert.ok(output.planId);
  };
  const args = ["update", "--merge", "--check"];
  await measure("workspace status", app, ["status"], "ok");
  await measure("workspace merge", app, args, "updates_available", { verify });
  await write(
    "regpick.config.mjs",
    `export default { plugins: Array.from({length: 10}, (_, i) => ({
    type: "file-transform", apiVersion: 1, name: "transform-" + i, version: "1",
    transform: ({content}) => content.replaceAll("UNUSED_TOKEN", "replacement")
  })) };`,
  );
  await measure("merge + 10 transforms", app, args, "updates_available", { verify });
  await measure("merge + transforms + TS", app, [...args, "--typecheck"], "updates_available", {
    verify(output) {
      verify(output);
      assert.equal(output.typecheck.status, "passed");
      assert.equal(output.typecheck.checkedFiles, size);
    },
  });
  assert.equal(await readFile(path.join(app, "regpick.lock.json"), "utf8"), lock);
}
