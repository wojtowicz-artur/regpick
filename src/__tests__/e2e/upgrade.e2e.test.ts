import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { interruptAfter } from "../helpers/interrupt.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
const original = "start\nbody\nend\n";
const incoming = "new\nbody\nend\n";
const registry = "registry.json";
const target = "src/button.ts";
const item = (name: string, target: string, content: string) => ({
  name,
  files: [{ path: name + ".ts", target, content }],
});

it.each(["dependency", "duplicate name"])(
  "preserves edits, registry identity and recovery state in a v5 project with a %s",
  async (scenario) => {
    const root = await mkdtemp(path.join(tmpdir(), "regpick-upgrade-"));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const cwd = path.join(root, "app");
    const graph = scenario === "dependency";
    const duplicate = scenario === "duplicate name";
    const options = {
      cwd,
      reject: false,
      env: { REGPICK_CACHE_DIR: path.join(root, "cache") },
    } as const;
    const run = (...args: string[]) => execa(process.execPath, [bin, ...args], options);
    const read = (file: string) => readFile(path.join(cwd, file), "utf8");
    const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
    const update = ["update", "--registry", registry, "--offline"];
    const preview = async (code: number) => {
      const result = await run(...update, "--merge", "--check", "--json");
      expect(result.exitCode, result.stderr + result.stdout).toBe(code);
      return readResult(result.stdout);
    };
    await mkdir(path.join(cwd, "src"), { recursive: true });
    const initial = item("button", target, original);
    const icon = item("icon", "src/icon.ts", "icon\n");
    await write(
      registry,
      JSON.stringify({
        items: graph ? [{ ...initial, registryDependencies: ["icon"] }, icon] : [initial],
      }),
    );
    const add = async (source: string) => {
      const result = await run("add", source, "button", "--yes", "--offline");
      expect(result.exitCode, result.stderr).toBe(0);
    };
    await add(registry);
    if (duplicate) {
      await write(
        "alt.json",
        JSON.stringify({ items: [item("button", "alt/button.ts", original)] }),
      );
      await add("alt.json");
    }
    const lock = await read(LOCKFILE_NAME);
    expect(JSON.parse(lock).lockfileVersion).toBe(5);
    const button = item("button", target, incoming);
    if (duplicate) {
      await write(
        "alt.json",
        JSON.stringify({ items: [item("button", "alt/button.ts", incoming)] }),
      );
    }
    await write(target, "my edit\n");
    if (graph) {
      const parent = { ...button, registryDependencies: ["icon"] };
      await write(registry, JSON.stringify({ items: [parent] }));
      expect(await preview(1)).toMatchObject({
        status: "error",
        error: { message: expect.stringContaining("icon") },
      });
      await write(registry, JSON.stringify({ items: [parent, icon] }));
    } else await write(registry, JSON.stringify({ items: [button] }));

    expect(await preview(1)).toMatchObject({
      status: "updates_available",
      components: [
        { files: { details: [{ action: "conflict", path: target, mergeIssue: "missing_base" }] } },
      ],
    });
    expect(await read(target)).toBe("my edit\n");
    expect(await read(LOCKFILE_NAME)).toBe(lock);
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);

    // Restore the original to exercise an approved update without overriding an edit.
    await write(target, original);
    await write("interrupt.mjs", interruptAfter(LOCKFILE_NAME));
    const interrupted = await execa(
      process.execPath,
      ["--import", "./interrupt.mjs", bin, ...update, "--yes"],
      options,
    );
    expect(interrupted.exitCode, interrupted.stderr).toBe(86);
    expect(await read(target)).toBe(incoming);
    expect(await readdir(cwd)).toContain(JOURNAL_NAME);
    const recovered = await run("init", "--yes");
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    expect(await read(target)).toBe(original);
    expect(await read(LOCKFILE_NAME)).toBe(lock);
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);

    const plan = await preview(1);
    expect(plan.planId).toMatch(/^[a-f0-9]{64}$/);
    const applied = await run(...update, "--yes", "--merge", "--expect-plan", plan.planId);
    expect(applied.exitCode, applied.stderr).toBe(0);
    const updated = await read(LOCKFILE_NAME);
    expect(JSON.parse(updated).lockfileVersion).toBe(5);
    expect(await preview(0)).toMatchObject({ status: "up_to_date", reason: "no_updates" });
    expect((await run(...update, "--merge", "--yes")).exitCode).toBe(0);
    expect(await read(LOCKFILE_NAME)).toBe(updated);
    expect(await read(target)).toBe(incoming);
    if (graph) expect(await read("src/icon.ts")).toBe("icon\n");
    if (duplicate) expect(await read("alt/button.ts")).toBe(original);
  },
  20000,
);

it.each([1, 2, 3, 4, 6])(
  "rejects unsupported v%i before planning or writing",
  async (version) => {
    const cwd = await mkdtemp(path.join(tmpdir(), "regpick-cutoff-"));
    onTestFinished(() => rm(cwd, { recursive: true, force: true }));
    const fixture = await readFile(path.resolve("src/__tests__/fixtures/lock-0.22.0.json"), "utf8");
    const raw =
      version === 3
        ? await readFile(path.resolve("src/__tests__/fixtures/lock-0.34.0.json"), "utf8")
        : fixture.replace('"lockfileVersion": 2', `"lockfileVersion": ${version}`);
    const lock = path.join(cwd, LOCKFILE_NAME);
    const local = path.join(cwd, target);
    await mkdir(path.dirname(local));
    await writeFile(local, "local edit");
    await writeFile(lock, raw);
    await writeFile(
      path.join(cwd, registry),
      JSON.stringify({ items: [item("button", target, incoming)] }),
    );
    for (const args of [
      ["update", "--check", "--json"],
      ["update", "--yes", "--overwrite"],
      ["add", registry, "button", "--yes", "--overwrite"],
      ["remove", "button", "--yes"],
    ]) {
      const result = await execa(process.execPath, [bin, ...args], {
        cwd,
        reject: false,
      });
      expect(result.exitCode).toBe(1);
      const message = args.includes("--json")
        ? JSON.parse(result.stdout).error.message
        : result.stderr;
      expect(message).toContain(`Unsupported lockfile version ${version}`);
      expect(message).toContain("Expected v5");
      expect(await readFile(lock, "utf8")).toBe(raw);
      expect(await readFile(local, "utf8")).toBe("local edit");
      expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
    }
  },
  20000,
);
