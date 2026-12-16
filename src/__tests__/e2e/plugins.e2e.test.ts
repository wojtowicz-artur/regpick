import { execa } from "execa";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("regpick e2e (plugins)", () => {
  const entryPath = path.resolve("dist/index.mjs");

  it.each([
    ["transform", "transform: code => code", /defineTransform/],
    ["path-resolver", "resolve: () => null", /resolve.targets/],
    [
      "registry-adapter",
      "canHandle:()=>true,load:async()=>({items:[]}),loadFileContent:async()=>''",
      /defineSource/,
    ],
    ["package-manager", "lockfiles:[],detect:()=>true,buildInstallCommands:()=>[]", /apiVersion 1/],
  ] as const)(
    "explains migration of %s for inline and module plugins before writing",
    async (type, methods, hint) => {
      const cwd = await fs.mkdtemp(path.join(tmpdir(), "regpick-migration-"));
      try {
        const plugin = `{type:${JSON.stringify(type)},name:"retired",${methods}}`;
        await fs.writeFile(path.join(cwd, "plugin.mjs"), "export default " + plugin);
        for (const entry of [plugin, '"./plugin.mjs"']) {
          await fs.writeFile(
            path.join(cwd, "regpick.config.mjs"),
            `export default {plugins:[${entry}]}`,
          );
          await expect(
            execa(process.execPath, [entryPath, "add", "missing.json", "card", "--yes"], { cwd }),
          ).rejects.toThrow(hint);
          expect((await fs.readdir(cwd)).sort()).toEqual(["plugin.mjs", "regpick.config.mjs"]);
        }
      } finally {
        await fs.rm(cwd, { recursive: true, force: true });
      }
    },
  );

  it("should install a component using an inline custom source defined in regpick.config.mjs", async () => {
    const testDir = path.join(tmpdir(), `regpick-adapter-e2e-${Date.now()}`);
    await fs.mkdir(testDir, { recursive: true });

    try {
      // Write minimal package.json
      await fs.writeFile(
        path.join(testDir, "package.json"),
        JSON.stringify({ name: "e2e-test", version: "1.0.0" }),
      );

      // Write regpick.config.mjs with our custom source
      const configContent = `
export default {
  resolve: { targets: {
    "registry:test": "src/test-components" },
  },
  plugins: [
    {
      type: "source", apiVersion: 1, version: "1",
      name: "mock-proto", scheme: "mock-proto",
      load: async () => JSON.stringify({ items: [{ name: "mock-button", type: "registry:test", files: [{ path: "mock-button.ts", content: "export const MockButton = () => <button>Hello</button>;" }] }] })
    }
  ]
};
`;
      await fs.writeFile(path.join(testDir, "regpick.config.mjs"), configContent);

      // The source must work for both listing and installation.
      const listResult = await execa(
        "node",
        [entryPath, "list", "mock-proto://my-custom-registry"],
        { cwd: testDir },
      );
      expect(listResult.stdout).toContain("mock-button");

      // Test add command
      const addRes = await execa(
        "node",
        [entryPath, "add", "mock-proto://my-custom-registry", "mock-button", "--yes"],
        { cwd: testDir, reject: false },
      );
      expect(addRes.exitCode, addRes.stderr).toBe(0);

      // Verify file got written
      const componentPath = path.join(testDir, "src/test-components/mock-button.ts");
      const content = await fs.readFile(componentPath, "utf-8");
      expect(content).toContain("export const MockButton");

      // Verify lockfile source tracking
      const lockfilePath = path.join(testDir, "regpick.lock.json");
      let lockfileContent = JSON.parse(await fs.readFile(lockfilePath, "utf8"));
      expect(lockfileContent.components["mock-button"]).toBeDefined();
      expect(lockfileContent.components["mock-button"].source).toBe(
        "mock-proto://my-custom-registry",
      );
    } finally {
      await fs.rm(testDir, { recursive: true, force: true });
    }
  }, 60000);

  it("should load plugins from external modules via string reference", async () => {
    const testDir = path.join(tmpdir(), `regpick-adapter-e2e-external-${Date.now()}`);
    await fs.mkdir(testDir, { recursive: true });

    try {
      await fs.writeFile(
        path.join(testDir, "package.json"),
        JSON.stringify({ name: "e2e-test-external", version: "1.0.0" }),
      );

      // create custom source module
      const adapterContent = `
export default {
  type: "source", apiVersion: 1, version: "1",
      name: "external-proto", scheme: "external-proto",
      load: async () => JSON.stringify({ items: [{ name: "external-card", type: "registry:test", files: [{ path: "card.ts", content: "export const Card = () => <div />;" }] }] })
};
`;
      await fs.writeFile(path.join(testDir, "custom-adapter.mjs"), adapterContent);

      const configContent = `
export default {
  resolve: { targets: {
    "registry:test": "src/test-components" },
  },
  plugins: ["./custom-adapter.mjs"]
};
`;
      await fs.writeFile(path.join(testDir, "regpick.config.mjs"), configContent);

      const listResult = await execa("node", [entryPath, "list", "external-proto://test"], {
        cwd: testDir,
      });
      expect(listResult.stdout).toContain("external-card");

      const addResult = await execa(
        "node",
        [entryPath, "add", "external-proto://test", "external-card", "--yes"],
        { cwd: testDir },
      );
      expect(addResult.exitCode).toBe(0);

      const componentPath = path.join(testDir, "src/test-components/card.ts");
      const content = await fs.readFile(componentPath, "utf-8");
      expect(content).toContain("export const Card");
    } finally {
      await fs.rm(testDir, { recursive: true, force: true });
    }
  }, 60000);
});
