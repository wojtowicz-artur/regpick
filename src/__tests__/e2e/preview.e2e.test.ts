import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const entry = path.resolve("dist/index.mjs");
let cwd: string;
const cli = (...args: string[]) => execa("node", [entry, ...args], { cwd });
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (value: string, dependencies: string[] = []) =>
  write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          files: [{ path: "button.ts", target: "button.ts", content: value }],
          dependencies,
        },
      ],
    }),
  );
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-preview-"));
  await manifest("original\n");
  return () => rm(cwd, { force: true, recursive: true });
});

it("previews add without running package commands, recovering or writing", async () => {
  await manifest("original\n", ["demo"]);
  await write(JOURNAL_NAME, "incomplete");
  await write("regpick.config.mjs", `export default {install:{packageManager:"unavailable"}}`);
  const files = await readdir(cwd);
  const preview = await cli("add", "registry.json", "button", "--dry-run", "--yes");
  expect(preview.stdout).toMatch(/create +button.ts/);
  expect(preview.stdout).toContain("dependency demo");
  expect(await readdir(cwd)).toEqual(files);
  expect(await read(JOURNAL_NAME)).toBe("incomplete");
});

it("requires explicit replacement consent even with --yes and reports the same conflict in a preview", async () => {
  const args = ["add", "registry.json", "button", "--yes"];
  await write("button.ts", "my original file");
  const { stdout } = await cli(...args, "--dry-run", "--json");
  expect(JSON.parse(stdout).components[0].files.details[0].action).toBe("conflict");
  await expect(cli(...args)).rejects.toThrow(/conflict.*button.ts.*--overwrite/);
  expect(await read("button.ts")).toBe("my original file");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  const approved = await cli(...args, "--overwrite", "--dry-run", "--json");
  expect(JSON.parse(approved.stdout).components[0].files.details[0].action).toBe("replace");
  await cli(...args, "--overwrite");
  const installed = await read(LOCKFILE_NAME);
  await write("button.ts", "customized");
  await manifest("new upstream");
  await expect(cli(...args)).rejects.toThrow(/conflict.*button.ts/);
  expect(await read("button.ts")).toBe("customized");
  expect(await read(LOCKFILE_NAME)).toBe(installed);
}, 15000);

it("supports a deliberate overwrite policy without changing the default", async () => {
  await write("button.ts", "customized");
  await write("regpick.config.json", JSON.stringify({ install: { overwritePolicy: "overwrite" } }));
  await cli("add", "registry.json", "button", "--yes");
  expect(await read("button.ts")).not.toBe("customized");
});

it("shows unified diffs, exits nonzero for pending changes and preserves state", async () => {
  await cli("add", "registry.json", "button", "--yes");
  await cli("update", "--check");
  const original = await read(LOCKFILE_NAME);
  await write("button.ts", "local\n");
  await manifest("upstream\n");
  const preview = await cli("update", "--diff");
  expect(preview.stdout).toMatch(/conflict +button.ts/);
  expect(preview.stdout).toContain("-local\n+upstream");
  await expect(cli("update", "--check")).rejects.toThrow(/Updates available/);
  expect(await read(LOCKFILE_NAME)).toBe(original);
  expect(await read("button.ts")).toBe("local\n");
}, 15000);

it("distinguishes local modifications, missing files and interrupted installs offline", async () => {
  await cli("add", "registry.json", "button", "--yes");
  await write("registry.json", "invalid");
  expect((await cli("status")).stdout).toMatch(/clean +button.ts/);
  await write("button.ts", "edited");
  expect((await cli("status")).stdout).toMatch(/modified +button.ts/);
  await cli("doctor");
  await rm(path.join(cwd, "button.ts"));
  expect((await cli("status")).stdout).toMatch(/missing +button.ts/);
  await write(JOURNAL_NAME, "pending");
  await expect(cli("doctor")).rejects.toThrow(/2 project issue/);
  expect(await read(JOURNAL_NAME)).toBe("pending");
}, 15000);

it("reports undeclared packages and skips already declared versions in both preview and execution", async () => {
  await manifest("content", ["react", "@example/kit@^2", "missing"]);
  await write(
    "package.json",
    JSON.stringify({ dependencies: { react: "18", "@example/kit": "^2" } }),
  );
  await write(
    "regpick.config.mjs",
    `export default {plugins: [{
    type: "package-manager", apiVersion: 1, version: "1",name:"test",detect:()=>true,
    buildInstallCommands:(deps)=>[{command:process.execPath,args:["pm.cjs",...deps]}]
  }]}`,
  );
  await write(
    "pm.cjs",
    `require("node:fs").writeFileSync("calls",process.argv.slice(2).join(","))`,
  );
  const preview = await cli("add", "registry.json", "button", "--dry-run");
  expect(preview.stdout).toContain("dependency missing");
  expect(preview.stdout).not.toMatch(/dependency (react|@example)/);
  await cli("add", "registry.json", "button", "--yes");
  expect(await read("calls")).toBe("missing");
  await expect(cli("doctor")).rejects.toThrow(/1 project issue/);
}, 15000);

it("does not commit when a target changes during preparation", async () => {
  await write(
    "regpick.config.mjs",
    `import fs from "node:fs";
  export default {plugins:[{type: "file-transform", apiVersion: 1, version: "1",name:"test",transform({content: code}){
    fs.writeFileSync("button.ts","concurrent change");
    return code;
  }}]}`,
  );
  await expect(cli("add", "registry.json", "button", "--yes")).rejects.toThrow(
    /Target changed while planning/,
  );
  expect(await read("button.ts")).toBe("concurrent change");
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("rejects incomplete dependency graphs before planning any writes", async () => {
  await write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          registryDependencies: ["missing"],
          files: [{ path: "button.ts", content: "button" }],
        },
      ],
    }),
  );
  await expect(cli("add", "registry.json", "button", "--yes")).rejects.toThrow(
    /Missing registry dependencies/,
  );
  expect(await readdir(cwd)).toEqual(["registry.json"]);
});

it("distinguishes an empty tracking scope from a clean project", async () => {
  for (const command of [["status"], ["doctor"], ["update", "--check"]]) {
    const { stdout } = await cli(...command);
    expect(stdout).toContain("No components tracked");
    expect(stdout).not.toContain("checks passed");
  }
});

it("inspects local files without executing the project's configuration", async () => {
  await cli("add", "registry.json", "button", "--yes");
  await write("regpick.config.mjs", 'throw new Error("config evaluated")');
  expect((await cli("status")).stdout).toMatch(/clean +button.ts/);
  expect((await cli("doctor")).stdout).toContain("Project checks passed.");
  await expect(cli("list", "registry.json")).rejects.toThrow(/ConfigError/);
}, 15000);
