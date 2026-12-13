import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

describe("argument validation before side effects", () => {
  const cli = path.resolve("bin/regpick.js");
  let cwd: string;
  const run = (...args: string[]) => execa("node", [cli, ...args], { cwd });
  beforeEach(async () => {
    cwd = await mkdtemp(path.join(tmpdir(), "regpick-args-"));
    return () => rm(cwd, { force: true, recursive: true });
  });

  it("rejects older Node releases before initializing a project", async () => {
    const result = await execa(
      "node",
      [
        "--input-type=module",
        "-e",
        `Object.defineProperty(process.versions, "node", { value: "22.12.0" });
       await import("node:url").then(({pathToFileURL}) => import(pathToFileURL(process.argv[1])));`,
        cli,
        "init",
        "--yes",
      ],
      { cwd, reject: false },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Regpick requires Node.js >=22.13.0. Detected 22.12.0.");
    expect(await readdir(cwd)).toEqual([]);
  });

  it("never treats --force=false as permission to overwrite the config", async () => {
    const file = path.join(cwd, "regpick.config.json");
    const content = '{"registry":{"sources":{"ui":"./ui.json"}}}';
    await writeFile(file, content);
    await expect(run("init", "--yes", "--force=false")).rejects.toThrow(/ValidationError.*--force/);
    expect(await readFile(file, "utf8")).toBe(content);
  });

  it("rejects a bad command before loading config or processing a pending journal", async () => {
    await writeFile(path.join(cwd, "regpick.mjs"), 'throw new Error("config loaded")');
    const journal = path.join(cwd, ".regpick-journal.json");
    await writeFile(journal, "pending");
    await expect(run("ad")).rejects.toThrow(/Unknown command/);
    await expect(run("add")).rejects.toThrow(/Missing registry/);
    expect(await readFile(journal, "utf8")).toBe("pending");
  });

  it("does not commit a partial selection", async () => {
    const manifest = path.resolve("examples/simple-utils-registry/registry.json");
    await expect(run("add", manifest, "--select=format-date,typo", "-y")).rejects.toThrow(
      /Unknown components: typo/,
    );
    expect(await readdir(cwd)).toEqual([]);
  });
});
