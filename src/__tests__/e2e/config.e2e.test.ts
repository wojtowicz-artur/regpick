import { execa } from "execa";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("imports the public defineConfig API without running the CLI", async () => {
  const script = `
    import { defineConfig } from "regpick";
    const config = defineConfig({ install: { overwritePolicy: "skip" } });
    console.log(config.install.overwritePolicy);
  `;
  const result = await execa("node", ["--input-type=module", "-e", script]);
  expect(result.stdout).toBe("skip");
  expect(result.stderr).toBe("");
});

it("keeps an existing config with init --yes and can replace it with --force", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "regpick-init-"));
  const file = path.join(cwd, "regpick.config.json");
  const entry = path.resolve("bin/regpick.js");
  try {
    const invalid = '{"registryUrl":"old"}';
    await writeFile(file, invalid);
    await execa("node", [entry, "init", "--yes"], { cwd });
    expect(await readFile(file, "utf8")).toBe(invalid);
    await expect(execa("node", [entry, "list", "utils"], { cwd })).rejects.toThrow(
      /ConfigError.*regpick.config.json/,
    );
    await execa("node", [entry, "init", "--force"], { cwd });
    const config = JSON.parse(await readFile(file, "utf8"));
    expect(config.install.overwritePolicy).toBe("prompt");
    expect(config.registry.sources).toEqual({});
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 15000);

it.each([
  [
    "mjs",
    'import { defineConfig } from "regpick"; export default defineConfig({ plugins: ["local-transform"] });',
  ],
  [
    "cjs",
    'const { defineConfig } = require("regpick"); module.exports = defineConfig({ plugins: ["local-transform"] });',
  ],
])(
  "supports older %s init templates and project-local plugin packages under npx",
  async (ext, config) => {
    const cwd = await mkdtemp(path.join(tmpdir(), "regpick-legacy-"));
    const entry = path.resolve("bin/regpick.js");
    try {
      await writeFile(path.join(cwd, "regpick.config." + ext), config);
      const plugin = path.join(cwd, "node_modules", "local-transform");
      await mkdir(plugin, { recursive: true });
      await writeFile(
        path.join(plugin, "package.json"),
        JSON.stringify({ name: "local-transform", type: "module", exports: "./index.js" }),
      );
      await writeFile(
        path.join(plugin, "index.js"),
        'export default { name: "upper", type: "file-transform", apiVersion: 1, version: "1", transform: ({content: code}) => code.toUpperCase() };',
      );
      await writeFile(
        path.join(cwd, "registry.json"),
        JSON.stringify({
          items: [{ name: "demo", files: [{ path: "demo.txt", content: "test" }] }],
        }),
      );
      const result = await execa("node", [entry, "add", "registry.json", "demo", "--yes"], { cwd });
      expect(result.stdout.match(/Done\./g)).toHaveLength(1);
      expect(await readFile(path.join(cwd, "src/components/ui/demo.txt"), "utf8")).toBe("TEST");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
  15000,
);
