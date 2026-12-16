import { execa } from "execa";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import type { RegpickLockfile } from "@/execution/lockfile/schema.js";

describe("installation and update", () => {
  const entry = path.resolve("dist/index.mjs");
  let cwd: string;
  const cli = (...args: string[]) => execa("node", [entry, ...args], { cwd });
  const read = (file: string) => readFile(path.join(cwd, file), "utf8");
  const lock = async (): Promise<RegpickLockfile> => JSON.parse(await read("regpick.lock.json"));
  const writeRegistry = (value: string) =>
    writeFile(
      path.join(cwd, "registry.json"),
      JSON.stringify({
        items: [
          { name: "other", files: [{ path: "other.ts", content: "unselected" }] },
          {
            name: "button",
            type: "registry:component",
            version: "2.0.0",
            files: [
              {
                path: "button.ts",
                content: `import { x } from "@/util"; export const name = "${value}";`,
              },
            ],
          },
        ],
      }),
    );

  beforeEach(async () => {
    cwd = await mkdtemp(path.join(tmpdir(), "regpick-install-"));
    await writeRegistry("initial");
    await mkdir(path.join(cwd, "ui"));
    await writeFile(path.join(cwd, "ui/util.ts"), "export const x = 1");
    await writeFile(
      path.join(cwd, "regpick.config.mjs"),
      `
      export default {
        install: { overwritePolicy: "skip" },
        resolve: { aliases: { "@/util": "./util" }, targets: { "registry:component": "ui" } },
        plugins: [{ type: "file-transform", apiVersion: 1, version: "1", name: "banner", transform: ({content: code}) => "// generated\\n" + code }],
      };`,
    );
    return () => rm(cwd, { force: true, recursive: true });
  });

  it("compares and stores transformed content consistently across add and update", async () => {
    await cli("add", "registry.json", "--select=button", "--yes");
    const content = await read("ui/button.ts");
    expect(content).toBe(
      '// generated\nimport { x } from "./util"; export const name = "initial";',
    );
    const before = await lock();
    expect(Object.keys(before.components)).toEqual(["button"]);
    expect(before.components.button).toMatchObject({
      version: "2.0.0",
      files: [{ path: "ui/button.ts", hash: computeHash(content) }],
    });
    await cli("update", "--yes");
    expect(await lock()).toEqual(before);
    await writeRegistry("new");
    await cli("update", "--yes");
    const after = await read("ui/button.ts");
    expect(after).toBe(content.replace("initial", "new"));
    expect((await lock()).components.button.files[0].hash).toBe(computeHash(after));
    await expect(read(".regpick-journal.json")).rejects.toMatchObject({ code: "ENOENT" });
  }, 15000);

  it("preserves skipped files and their lock records until --overwrite is explicit", async () => {
    await cli("add", "registry.json", "button", "--yes");
    const before = await lock();
    await writeFile(path.join(cwd, "ui/button.ts"), "local edits");
    await writeRegistry("changed");
    await cli("add", "registry.json", "button", "--yes");
    expect(await read("ui/button.ts")).toBe("local edits");
    expect(await lock()).toEqual(before);
    await cli("add", "registry.json", "button", "--yes", "--overwrite");
    expect(await read("ui/button.ts")).toContain("changed");
  }, 15000);

  it("rejects conflicting destinations before writing either component", async () => {
    const items = ["first", "second"].map((name) => ({
      name,
      files: [{ path: "same.ts", content: name }],
    }));
    await writeFile(path.join(cwd, "registry.json"), JSON.stringify({ items }));
    await expect(cli("add", "registry.json", "--all", "--yes")).rejects.toThrow(
      /Multiple registry files target the same path/,
    );
    await expect(read("src/components/ui/same.ts")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(read(".regpick-journal.json")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports a synchronous transform error before touching the journal or files", async () => {
    await writeFile(
      path.join(cwd, "regpick.config.mjs"),
      `
      export default { plugins: [{
        type: "file-transform", apiVersion: 1, version: "1", name: "bad", transform() { throw new Error("broken"); }
      }] };`,
    );
    await expect(cli("add", "registry.json", "button", "--yes")).rejects.toThrow(
      /PluginError.*bad.*transform failed/,
    );
    for (const file of [
      ".regpick-journal.json",
      "regpick.lock.json",
      "src/components/ui/button.ts",
    ]) {
      await expect(read(file)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });
});
