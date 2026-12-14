import { Effect } from "effect";
import { execa } from "execa";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { commandProgram } from "@/bootstrap.js";
import { FileSystemError } from "@/core/errors.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { prepareStarter } from "@/execution/starter.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { createMockPrompt } from "../helpers/integration.js";

const bin = path.resolve("dist/index.mjs");
let cwd: string;
const run = (dir: string, ...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd: dir, env: { CI: "true" } });
const create = (...args: string[]) => run(cwd, "create", ...args);
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-create-"));
  return () => rm(cwd, { recursive: true, force: true });
});

it.each(["registry", "source", "transform", "resource"])(
  "creates a working %s project without installing dependencies",
  async (kind) => {
    const name = "team-" + kind;
    const dir = path.join(cwd, name);
    const args = kind === "registry" ? ["registry", name] : ["plugin", name, "--type", kind];
    const preview = await create(...args, "--dry-run", "--yes");
    expect(preview.stdout).toContain("package.json");
    expect(await readdir(cwd)).toEqual([]);
    await create(...args, "--yes");
    const files = await readdir(dir);
    expect(files).not.toContain("node_modules");
    expect(files).toContain("README.md");
    for (const file of files) expect(preview.stdout).toContain(file);
    const read = (file: string) => readFile(path.join(dir, file), "utf8");
    const pkg = JSON.parse(await read("package.json"));
    expect(pkg.private).toBe(true);
    expect(pkg.devDependencies.regpick).toBe((await run(cwd, "--version")).stdout);
    await run(dir, "validate", "demo", "--offline");
    const planned = await run(dir, "preview", "add", "demo", "label", "--diff", "--offline");
    expect(planned.stdout).toContain("label.ts");
    expect(await readdir(dir)).toEqual(files);
    await run(dir, "add", "demo", "label", "--yes", "--offline");
    const label = await read("src/label.ts");
    expect(label).toContain("value.trim()");
    if (kind === "transform") expect(label).toContain("// From team-transform");
    if (kind === "resource") {
      expect(JSON.parse(await read("tokens.json")).theme.radius).toBe(8);
      expect(await read("theme.css")).toContain("--radius: 8px;");
    }
    if (kind === "source")
      expect(await read("regpick.lock.json")).toContain("team-source://catalog");
  },
  20000,
);

it("does not evaluate the parent configuration or replace an existing directory", async () => {
  await writeFile(path.join(cwd, "regpick.config.mjs"), 'throw new Error("untrusted")');
  await create("registry", "catalog", "--yes");
  const target = path.join(cwd, "catalog", "label.ts");
  await writeFile(target, "local");
  await expect(create("registry", "catalog", "--yes")).rejects.toThrow(/already exists/);
  expect(await readFile(target, "utf8")).toBe("local");
});

it("requires explicit consent and complete arguments outside the terminal", async () => {
  await expect(create("registry", "catalog")).rejects.toThrow(/--yes/);
  await expect(create("plugin", "team", "--yes")).rejects.toThrow(/--type/);
  expect(await readdir(cwd)).toEqual([]);
});

it.each(["..", "../escape", "a/b", "a\\b", "con", "regpick", "x;bad", "white space"])(
  "refuses unsafe names %s",
  async (name) => {
    await expect(create("registry", name, "--yes")).rejects.toThrow(/directory name/);
    expect(await readdir(cwd)).toEqual([]);
  },
);

it("cancels the wizard before creating a directory", async () => {
  const prompt = createMockPrompt();
  prompt.select
    .mockReturnValueOnce(Effect.succeed("plugin"))
    .mockReturnValueOnce(Effect.succeed("resource"));
  prompt.text.mockReturnValueOnce(Effect.succeed("my-tokens"));
  prompt.confirm.mockReturnValueOnce(Effect.succeed(false));
  const intent = parseCliArgs(["create", "--cwd", cwd], true, "false")!;
  await expect(
    Effect.runPromise(
      commandProgram(intent).pipe(
        Effect.provideService(PromptPort, prompt),
        Effect.provide(createNodeFileSystemLive()),
      ),
    ),
  ).rejects.toThrow(/cancelled/);
  expect(prompt.confirm).toHaveBeenCalledWith(expect.objectContaining({ initialValue: false }));
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("tokens.json"));
  expect(await readdir(cwd)).toEqual([]);
});

it("fails closed if a new destination appears during approval", async () => {
  const layer = createNodeFileSystemLive();
  const plan = await Effect.runPromise(
    prepareStarter(cwd, "fresh", { "package.json": "{}" }).pipe(Effect.provide(layer)),
  );
  await mkdir(plan.directory);
  await expect(Effect.runPromise(plan.write.pipe(Effect.provide(layer)))).rejects.toThrow(
    /Cannot create/,
  );
  expect(await readdir(plan.directory)).toEqual([]);
});

it("rejects symlinks to an existing project", async () => {
  const other = path.join(cwd, "other");
  await mkdir(other);
  await symlink(other, path.join(cwd, "alias"), "junction");
  await expect(create("registry", "alias", "--yes")).rejects.toThrow(/already exists/);
  expect(await readdir(other)).toEqual([]);
});

it.each([true, false])(
  "rolls back a failed write and preserves concurrent edits (%s)",
  async (edited) => {
    const fs = await Effect.runPromise(
      FileSystemPort.pipe(Effect.provide(createNodeFileSystemLive())),
    );
    const broken = {
      ...fs,
      writeFile: (...args: Parameters<typeof fs.writeFile>) =>
        Effect.gen(function* () {
          if (!args[0].endsWith("second")) return yield* fs.writeFile(...args);
          if (edited) yield* fs.writeFile(path.join(cwd, "fresh", "first"), "mine");
          return yield* new FileSystemError({ message: "interrupted" });
        }),
    };
    const program = prepareStarter(cwd, "fresh", { first: "ours", second: "ours" }).pipe(
      Effect.flatMap((plan) => plan.write),
      Effect.provideService(FileSystemPort, broken),
    );
    await expect(Effect.runPromise(program)).rejects.toThrow(/interrupted/);
    if (edited) expect(await readFile(path.join(cwd, "fresh", "first"), "utf8")).toBe("mine");
    else expect(await readdir(cwd)).toEqual([]);
  },
);

it("rejects a missing parent directory even for a preview", async () => {
  await expect(
    create("registry", "catalog", "--dry-run", "--cwd", path.join(cwd, "missing")),
  ).rejects.toThrow(/existing parent directory/);
  expect(await readdir(cwd)).toEqual([]);
});
