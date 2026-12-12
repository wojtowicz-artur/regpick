import { execa } from "execa";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

describe("package manager integration", () => {
  const cli = path.resolve("bin/regpick.js");
  let cwd: string;
  const install = () => execa("node", [cli, "add", "registry.json", "button", "--yes"], { cwd });
  const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
  const registry = (dependencies: string[], devDependencies: string[] = []) =>
    write(
      "registry.json",
      JSON.stringify({
        items: [
          {
            name: "button",
            dependencies,
            devDependencies,
            files: [{ path: "button.ts", content: "generated" }],
          },
        ],
      }),
    );

  beforeEach(async () => {
    cwd = await mkdtemp(path.join(tmpdir(), "regpick package manager "));
    await registry(["react"]);
    return () => rm(cwd, { force: true, recursive: true });
  });

  it.each([
    [
      "missing manager",
      'export default {install: {packageManager:"not-installed"}}',
      /plugin not found/,
    ],
    [
      "invalid commands",
      `export default {plugins: [{
      type:"package-manager", name:"bad", lockfiles:[], detect: () => true,
      buildInstallCommands: () => [{command: "node", args: "invalid"}],
    }]}`,
      /Cannot prepare installation commands/,
    ],
    [
      "failing plugin",
      `export default {plugins: [{
      type:"package-manager", name:"bad", lockfiles:[], detect: () => true,
      buildInstallCommands: () => { throw new Error("plan failed") },
    }]}`,
      /Cannot prepare installation commands/,
    ],
  ] as const)("rejects %s before touching component files or state", async (_, source, failure) => {
    await write("regpick.mjs", source);
    await expect(install()).rejects.toThrow(failure);
    expect((await readdir(cwd)).sort()).toEqual(["registry.json", "regpick.mjs"]);
  });

  it("rejects command-line options in registry dependencies before writing", async () => {
    await registry(["react"], ["--help"]);
    await expect(install()).rejects.toThrow(/Invalid dependency specification/);
    expect(await readdir(cwd)).toEqual(["registry.json"]);
  });

  it("passes each dependency as one literal argument and runs the planned commands in order", async () => {
    const deps = ["@scope/name@^1.0", "local@file:./a folder", "react@>=18 <20"];
    const dev = ["@types/react"];
    await registry(deps, dev);
    await write(
      "installer script.cjs",
      `
      const fs = require("node:fs");
      if (!fs.existsSync("regpick.lock.json")) process.exit(1);
      const data = fs.existsSync("calls.json") ? JSON.parse(fs.readFileSync("calls.json", "utf8")) : [];
      data.push(process.argv.slice(2));
      fs.writeFileSync("calls.json", JSON.stringify(data));
    `,
    );
    await write(
      "regpick.mjs",
      `export default {
      plugins: [{
        type: "package-manager", name: "local", lockfiles: [],
        detect: async () => true,
        buildInstallCommands: (deps, dev) => [deps, dev].map(args => ({
          command: process.execPath, args: ["installer script.cjs", ...args],
        })),
      }],
    }`,
    );
    await install();
    expect(JSON.parse(await readFile(path.join(cwd, "calls.json"), "utf8"))).toEqual([deps, dev]);
    expect(await readdir(cwd)).not.toContain(".regpick-journal.json");
  });
});
