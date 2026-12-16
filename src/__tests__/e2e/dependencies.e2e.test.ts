import { execa } from "execa";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";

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
      "non-boolean detection",
      'export default {plugins: [{type:"package-manager",apiVersion:1,version:"1",name:"bad",detect:()=>"yes",buildInstallCommands:()=>[]}]}',
      /Failed to detect package manager bad/,
    ],
    [
      "reserved manager name",
      'export default {plugins: [{type:"package-manager",apiVersion:1,version:"1",name:"npm",detect:()=>true,buildInstallCommands:()=>[]}]}',
      /custom package manager name/,
    ],
    [
      "duplicate extension across kinds",
      'export default {plugins: [{type:"package-manager",apiVersion:1,version:"1",name:"acme",detect:()=>true,buildInstallCommands:()=>[]},{type:"file-transform",apiVersion:1,version:"1",name:"acme",transform:()=>null}]}',
      /Duplicate extension: acme/,
    ],
    [
      "missing manager",
      'export default {install: {packageManager:"not-installed"}}',
      /plugin not found/,
    ],
    [
      "invalid commands",
      `export default {plugins: [{
      type: "package-manager", apiVersion: 1, version: "1", name:"bad", detect: () => true,
      buildInstallCommands: () => [{command: "node", args: "invalid"}],
    }]}`,
      /Cannot prepare installation commands/,
    ],
    [
      "failing plugin",
      `export default {plugins: [{
      type: "package-manager", apiVersion: 1, version: "1", name:"bad", detect: () => true,
      buildInstallCommands: () => { throw new Error("plan failed") },
    }]}`,
      /Cannot prepare installation commands/,
    ],
  ] as const)("rejects %s before touching component files or state", async (_, source, failure) => {
    await write("regpick.config.mjs", source);
    await expect(install()).rejects.toThrow(failure);
    expect((await readdir(cwd)).sort()).toEqual(["registry.json", "regpick.config.mjs"]);
  });

  it("rejects command-line options in registry dependencies before writing", async () => {
    await registry(["react"], ["--help"]);
    for (const flags of [["--dry-run"], ["--offline"], []])
      await expect(
        execa(process.execPath, [cli, "add", "registry.json", "button", "--yes", ...flags], {
          cwd,
        }),
      ).rejects.toThrow(/Invalid dependency specification/);
    expect(await readdir(cwd)).toEqual(["registry.json"]);
  });

  it("reports all conflicting owners in preview and execution before touching the project", async () => {
    await write("package.json", JSON.stringify({ dependencies: { react: "^18.3.0" } }));
    await write(
      "registry.json",
      JSON.stringify({
        items: [
          {
            name: "button",
            dependencies: ["react@^18.0.0"],
            registryDependencies: ["dialog"],
            files: [{ path: "button.ts", content: "generated" }],
          },
          { name: "dialog", devDependencies: ["react@^19.0.0"], files: [] },
        ],
      }),
    );
    await write("regpick.config.mjs", 'export default {install:{packageManager:"not-installed"}}');
    const before = await readdir(cwd);
    for (const flag of ["--dry-run", "--overwrite"]) {
      const { exitCode, stderr } = await execa(
        "node",
        [cli, "add", "registry.json", "button", "--yes", flag],
        { cwd, reject: false },
      );
      expect(exitCode).toBe(1);
      expect(stderr).toContain("Dependency conflict detected");
      expect(stderr).toContain("No compatible version found for react");
      expect(stderr).toContain("Project: ^18.3.0");
      expect(stderr).toContain("button: ^18.0.0");
      expect(stderr).toContain("dialog: ^19.0.0");
      expect(await readdir(cwd)).toEqual(before);
    }
  });

  it("uses the same single intersected argument for preview and the package manager", async () => {
    await registry(["@org/ui@>=1 <4", "react@^18"], ["@org/ui@>=2 <5", "react"]);
    await write("package.json", JSON.stringify({ optionalDependencies: { react: "~18.3.0" } }));
    await write(
      "regpick.config.mjs",
      `export default {plugins: [{
      type: "package-manager", apiVersion: 1, version: "1", name:"test", detect: () => true,
      buildInstallCommands:(deps,dev)=>[{command:process.execPath,args:["pm.cjs", ...deps, ...dev]}]
    }]}`,
    );
    await write(
      "pm.cjs",
      'require("node:fs").writeFileSync("calls", JSON.stringify(process.argv.slice(2)))',
    );
    const preview = await execa("node", [cli, "add", "registry.json", "button", "--dry-run"], {
      cwd,
    });
    expect(preview.stdout).toContain("dependency @org/ui@>=2.0.0 <4.0.0-0");
    expect(preview.stdout).not.toContain("dependency react");
    await install();
    expect(JSON.parse(await readFile(path.join(cwd, "calls"), "utf8"))).toEqual([
      "@org/ui@>=2.0.0 <4.0.0-0",
    ]);
  });

  it("distinguishes an undeclared package from an incompatible version in doctor", async () => {
    await registry(["@org/ui@^2", "react@18"]);
    await write(
      "package.json",
      JSON.stringify({ dependencies: { "@org/ui": "2.1.0", react: "18.2.0" } }),
    );
    await install();
    const readLock = () => readFile(path.join(cwd, "regpick.lock.json"), "utf8");
    const original = await readLock();
    await write("package.json", JSON.stringify({ devDependencies: { "@org/ui": "^1.0.0" } }));
    const { exitCode, stdout, stderr } = await execa("node", [cli, "doctor"], {
      cwd,
      reject: false,
    });
    expect(exitCode).toBe(1);
    expect(stdout + stderr).toContain("Undeclared package in package.json: react@18");
    expect(stdout + stderr).toContain("No compatible version found for @org/ui");
    expect(stderr).toContain("2 project issue");
    expect(await readLock()).toBe(original);
  });

  it("checks a changed requirement against a retained component and replaces the old requirement", async () => {
    await write("package.json", JSON.stringify({ dependencies: { react: "18" } }));
    const manifest = (version: string, label = "18") =>
      write(
        "registry.json",
        JSON.stringify({
          items: [
            {
              name: "button",
              dependencies: ["react@" + version],
              files: [{ path: "button.ts", target: "button.ts", content: version }],
            },
            { name: "label", dependencies: ["react@" + label], files: [] },
          ],
        }),
      );
    await manifest("18");
    await execa("node", [cli, "add", "registry.json", "--all", "--yes"], { cwd });
    const read = (file: string) => readFile(path.join(cwd, file), "utf8");
    const lock = await read("regpick.lock.json");
    await write("package.json", JSON.stringify({ dependencies: { react: "19" } }));
    await manifest("19");
    await expect(execa("node", [cli, "update", "--yes"], { cwd })).rejects.toThrow(/label: 18/);
    expect(await read("button.ts")).toBe("18");
    expect(await read("regpick.lock.json")).toBe(lock);
    expect(await readdir(cwd)).not.toContain(".regpick-journal.json");
    await manifest("19", "19");
    await execa("node", [cli, "update", "--yes"], { cwd });
    expect(await read("button.ts")).toBe("19");
  }, 15000);

  it("checks unchanged requirements during code updates, including retained transitive dependencies", async () => {
    const project = (react: string) =>
      write("package.json", JSON.stringify({ dependencies: { react } }));
    const manifest = (version: string) =>
      write(
        "registry.json",
        JSON.stringify({
          items: [
            { name: "theme", devDependencies: ["react@18"], files: [] },
            { name: "label", registryDependencies: ["theme"], files: [] },
            ...["button", "dialog", "unrelated"].map((name) => ({
              name,
              dependencies: name === "dialog" ? ["react@18"] : [],
              registryDependencies: name === "button" ? ["label"] : [],
              files: [{ path: name + ".ts", target: name + ".ts", content: version }],
            })),
          ],
        }),
      );
    const run = (...args: string[]) => execa(process.execPath, [cli, ...args], { cwd });
    const read = (file: string) => readFile(path.join(cwd, file), "utf8");
    await project("18");
    await manifest("first");
    await run("add", "registry.json", "--all", "--yes");
    const lock = await read("regpick.lock.json");
    await project("19");
    await manifest("second");
    for (const selection of [["button"], ["button", "--exclude", "label"], ["dialog"]]) {
      const { stdout, exitCode } = await execa(
        process.execPath,
        [cli, "update", ...selection, "--check", "--json"],
        { cwd, reject: false },
      );
      expect(exitCode).toBe(1);
      expect(readResult(stdout)).toMatchObject({
        status: "error",
        error: {
          code: "ValidationError",
          details: {
            conflicts: [
              {
                package: "react",
                declared: "19",
                requirements: expect.arrayContaining([
                  expect.objectContaining({ component: "theme", version: "18" }),
                  expect.objectContaining({ component: "dialog", version: "18" }),
                ]),
              },
            ],
          },
        },
      });
    }
    await expect(run("update", "button", "--yes", "--overwrite")).rejects.toThrow(
      /No compatible version/,
    );
    expect(await read("button.ts")).toBe("first");
    expect(await read("regpick.lock.json")).toBe(lock);
    expect(await readdir(cwd)).not.toContain(".regpick-journal.json");
    await run("update", "unrelated", "--yes");
    expect(await read("unrelated.ts")).toBe("second");
    await project("18");
    await run("update", "button", "--yes");
    expect(await read("button.ts")).toBe("second");
  }, 20000);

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
      "regpick.config.mjs",
      `export default {
      plugins: [{
        type: "package-manager", apiVersion: 1, version: "1", name: "local",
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
