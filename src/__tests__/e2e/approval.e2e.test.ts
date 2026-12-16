import { execa } from "execa";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { createRegpick } from "@/client.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string, cache: string;
const cli = (...args: string[]) =>
  execa(process.execPath, [bin, ...args], { cwd, env: { REGPICK_CACHE_DIR: cache } });
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const content = (size: number) => "export const size = " + size + "\n";
const release = (size: number, dependencies: string[] = []) =>
  write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          dependencies,
          registryDependencies: ["icon"],
          files: [{ path: "button.ts", target: "button.ts", content: content(size) }],
        },
        {
          name: "icon",
          files: [{ path: "icon.ts", target: "icon.ts", content: "export const icon = 'ok'\n" }],
        },
      ],
    }),
  );
const preview = async (...args: string[]) =>
  readResult((await cli("update", "button", "--diff", "--json", ...args)).stdout);
const apply = (id: string, ...args: string[]) =>
  cli("update", "button", "--expect-plan", id, "--yes", ...args);
beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "regpick-approved-"));
  cwd = path.join(root, "project");
  cache = path.join(root, "cache");
  await mkdir(cwd);
  await release(14);
  await cli("add", "registry.json", "button", "--portable", "--yes");
  await release(16);
  return () => rm(root, { recursive: true, force: true });
});

it("binds CI, human output and the SDK to identical file actions and rejects a moving registry", async () => {
  const plan = await preview("--merge");
  expect(plan.planId).toMatch(/^[a-f0-9]{64}$/);
  expect(plan.components[0].files.details[0].diff).toContain("size = 16");
  expect((await cli("update", "button", "--merge", "--diff")).stdout).toContain(plan.planId);
  const sdk = createRegpick({ cwd });
  expect(await sdk.planUpdate({ components: ["button"], merge: true })).toMatchObject({
    planId: plan.planId,
  });
  const ci = await execa(
    process.execPath,
    [bin, "update", "button", "--check", "--merge", "--json"],
    { cwd, reject: false },
  );
  expect(ci.exitCode).toBe(1);
  expect(readResult(ci.stdout).planId).toEqual(plan.planId);
  const lock = await read(LOCKFILE_NAME);
  const bases = await readdir(path.join(cwd, ".regpick/bases"));
  await release(18);
  await expect(apply(plan.planId, "--merge")).rejects.toThrow(/no longer matches --expect-plan/);
  expect(await read("button.ts")).toEqual(content(14));
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await readdir(path.join(cwd, ".regpick/bases"))).toEqual(bases);
  const next = await preview("--merge");
  expect(next.planId).not.toEqual(plan.planId);
  await apply(next.planId, "--merge");
  expect(await read("button.ts")).toEqual(content(18));
  await expect(apply(next.planId, "--merge")).rejects.toThrow(/no longer matches/);
  expect(await preview("--merge")).not.toHaveProperty("planId");
}, 20000);

it("binds unchanged dependencies, declared versions, configuration, selected names and write policy", async () => {
  const { planId } = await preview();
  for (const flags of [
    ["--merge"],
    ["--overwrite"],
    ["--exclude", "icon"],
    ["--registry", "registry.json"],
  ])
    await expect(apply(planId, ...flags)).rejects.toThrow(/no longer matches/);
  await write("icon.ts", "local icon");
  await expect(apply(planId)).rejects.toThrow(/no longer matches/);
  let current = await preview();
  await write("package.json", JSON.stringify({ dependencies: { lib: "1.0.0" } }));
  await expect(apply(current.planId)).rejects.toThrow(/no longer matches/);
  current = await preview();
  await write("regpick.config.json", JSON.stringify({ install: { packageManager: "yarn" } }));
  await expect(apply(current.planId)).rejects.toThrow(/no longer matches/);
  current = await preview();
  await release(16, ["zod"]);
  await expect(apply(current.planId)).rejects.toThrow(/no longer matches/);
  expect(await read("button.ts")).toBe(content(14));
  expect(await readdir(cwd)).not.toContain("node_modules");
}, 20000);

it("never substitutes a plan identifier for approval or for conflict resolution", async () => {
  await write("button.ts", "customized");
  const { planId } = await preview();
  await expect(apply(planId)).rejects.toThrow(/conflict/);
  await expect(apply(planId, "--overwrite")).rejects.toThrow(/no longer matches/);
  await expect(cli("update", "button", "--expect-plan", planId)).rejects.toThrow(/--yes/);
  await expect(apply("bad")).rejects.toThrow(/64-character/);
  await expect(apply(planId, "--dry-run")).rejects.toThrow(/applying/);
  await write(JOURNAL_NAME, "incomplete");
  await expect(apply(planId)).rejects.toThrow(/pending operation/);
  expect(await read(JOURNAL_NAME)).toBe("incomplete");
  expect(await read("button.ts")).toBe("customized");
}, 15000);
