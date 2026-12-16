import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { Effect } from "effect";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { commandProgram } from "@/bootstrap.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { createMockPrompt } from "../helpers/integration.js";
import { prepareEdit } from "@/interfaces/config/edit.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("dist/index.mjs");
let cwd: string;
const file = "regpick.config.json";
const write = (name: string, content: string) => writeFile(path.join(cwd, name), content);
const read = (name: string) => readFile(path.join(cwd, name), "utf8");
const run = (...args: string[]) => execa(process.execPath, [bin, ...args, "--cwd", cwd]);
beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "regpick-settings-"));
  cwd = path.join(root, "project");
  await mkdir(cwd);
  return () => rm(root, { recursive: true, force: true });
});

it("previews an alias, uses it for real operations and keeps installations after removal", async () => {
  await write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          files: [{ path: "button.ts", target: "button.ts", content: "export const id=1;" }],
        },
      ],
    }),
  );
  const add = ["registry", "add", "team.ui", "./registry.json"];
  expect((await run(...add, "--dry-run", "--yes")).stdout).toContain("Preview only");
  await expect(run(...add)).rejects.toThrow(/--yes/);
  expect(await readdir(cwd)).toEqual(["registry.json"]);
  await run(...add, "--yes");
  expect(JSON.parse(await read(file))).toEqual({
    registry: { sources: { "team.ui": "./registry.json" } },
  });
  await expect(run(...add, "--yes")).rejects.toThrow(/already exists/);
  expect((await run("registry", "get", "team.ui")).stdout).toContain("./registry.json");
  expect((await run("list", "team.ui")).stdout).toContain("button");
  await run("add", "team.ui", "button", "--yes");
  const lock = await read(LOCKFILE_NAME);
  await run("registry", "set", "team.ui", "./another.json", "--yes");
  expect((await run("registry", "list")).stdout).toContain("./another.json");
  await run("registry", "remove", "team.ui", "--yes");
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await read("button.ts")).toContain("export const");
}, 20000);

it.each(["ts", "mjs", "cjs"])(
  "edits a generated %s config without losing the wrapper",
  async (ext) => {
    if (ext === "ts") await write("tsconfig.json", "{}");
    if (ext === "cjs") await write("package.json", '{"type":"commonjs"}');
    await run("init", "--yes");
    await run("config", "set", "registry.preferManifestTarget", "false", "--yes");
    expect((await run("config", "get", "registry.preferManifestTarget")).stdout).toContain("false");
    await run("config", "set", "install.overwritePolicy", "skip", "--yes");
    expect(await read("regpick.config." + ext)).toContain('"overwritePolicy": "skip"');
    await run("config", "unset", "install.overwritePolicy", "--yes");
    expect((await run("config", "show")).stdout).toContain('"overwritePolicy": "prompt"');
  },
  15000,
);

it("uses local overrides without copying parent or package settings", async () => {
  const parent = '{"registry":{"sources":{"ui":"./inherited"}}}';
  await write("../regpick.json", parent);
  const pkg = '{"regpick":{"install":{"packageManager":"pnpm"}}}';
  await write("package.json", pkg);
  await expect(run("registry", "remove", "ui", "--yes")).rejects.toThrow(/local override/);
  await expect(run("registry", "add", "ui", "./local", "--yes")).rejects.toThrow(/already exists/);
  await run("config", "set", "install.packageManager", "npm", "--yes");
  expect(JSON.parse(await read(file))).toEqual({ install: { packageManager: "npm" } });
  await run("config", "unset", "install.packageManager", "--yes");
  expect((await run("config", "get", "install.packageManager")).stdout).toContain("pnpm");
  expect(await read("../regpick.json")).toBe(parent);
  expect(await read("package.json")).toBe(pkg);
});

it("skips executable modules, duplicate JSON keys, ambiguous files and pending operations", async () => {
  const code = 'throw new Error("unexpected evaluation");';
  const edit = () => run("registry", "add", "ui", "./local", "--yes");
  await write("regpick.config.mjs", code);
  await expect(edit()).rejects.toThrow(/Cannot safely edit/);
  expect(await read("regpick.config.mjs")).toBe(code);
  await write(file, '{"install":{},"install":{}}');
  await expect(edit()).rejects.toThrow(/Multiple local/);
  await rm(path.join(cwd, "regpick.config.mjs"));
  await expect(edit()).rejects.toThrow(/unique keys/);
  await write(JOURNAL_NAME, "pending");
  await expect(edit()).rejects.toThrow(/pending operation/);
  expect(await read(JOURNAL_NAME)).toBe("pending");
});

it.skipIf(process.platform === "win32")("refuses a symlinked config", async () => {
  await write("outside.json", "{}");
  await symlink(path.join(cwd, "outside.json"), path.join(cwd, file));
  await expect(run("registry", "add", "ui", "./local", "--yes")).rejects.toThrow(/symlinks/);
  expect(await read("outside.json")).toBe("{}");
});

it("redacts URL credentials and query values in lists and previews", async () => {
  await write(
    file,
    '{"registry":{"sources":{"ui":"https://user:secret@example.com/r?key=REDACTION_SENTINEL"}}}',
  );
  for (const args of [
    ["registry"],
    ["config"],
    ["registry", "set", "ui", "https://example.com/v?key=REDACTION_SENTINEL", "--dry-run"],
  ]) {
    const { stdout } = await run(...args);
    expect(stdout).toContain("example.com");
    expect(stdout).not.toMatch(/secret|REDACTION_SENTINEL/);
  }
});

it.each([
  "registry add __proto__ x",
  "registry add ui https://user:secret@example.org",
  "config set install.allowOutsideProject true",
  "config set install.packageManager npmm",
  "config set registry.preferManifestTarget no",
  "config set install.overwritePolicy force",
])("blocks invalid edit %s", async (args) => {
  await expect(run(...args.split(" "), "--yes")).rejects.toThrow(/ValidationError/);
  expect(await readdir(cwd)).toEqual([]);
});

it.each(["changed", "created", "other"])("rejects stale config writes (%s)", async (change) => {
  if (change !== "created") await write(file, "{}");
  const layer = createNodeFileSystemLive();
  const plan = await Effect.runPromise(
    prepareEdit({
      command: "registry",
      operation: "add",
      key: "ui",
      value: "./ui",
      flags: { cwd },
    }).pipe(Effect.provide(layer)),
  );
  const target = change === "other" ? "regpick.json" : file;
  await write(target, '{"install":{}}');
  await expect(Effect.runPromise(plan.write.pipe(Effect.provide(layer)))).rejects.toThrow(
    /changed|Failed to write|Multiple local/,
  );
  expect(await read(target)).toBe('{"install":{}}');
});

it("defaults to declining an interactive edit and leaves a cancelled config unchanged", async () => {
  const text = '{"install":{"packageManager":"npm"}}';
  await write(file, text);
  const prompt = createMockPrompt();
  prompt.confirm.mockReturnValueOnce(Effect.succeed(false));
  const command = commandProgram({
    command: "config",
    operation: "set",
    key: "install.packageManager",
    value: "pnpm",
    flags: { cwd },
  });
  await expect(
    Effect.runPromise(
      command.pipe(
        Effect.provideService(PromptPort, prompt),
        Effect.provide(createNodeFileSystemLive()),
      ),
    ),
  ).rejects.toThrow(/unchanged/);
  expect(prompt.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
  expect(await read(file)).toBe(text);
});

it("preserves unrelated options and CRLF in a checked out init module", async () => {
  const module = "regpick.config.ts";
  const text =
    'export default {\r\n  "plugins": ["./local.mjs"],\r\n  "resolve": {"aliases":{"@":"src"}}\r\n};\r\n';
  await write(module, text);
  await run("registry", "add", "ui", "./ui", "--yes");
  const next = await read(module);
  expect(next).not.toMatch(/(?<!\r)\n/);
  expect(JSON.parse(next.slice("export default ".length, -3))).toEqual({
    plugins: ["./local.mjs"],
    resolve: { aliases: { "@": "src" } },
    registry: { sources: { ui: "./ui" } },
  });
});
