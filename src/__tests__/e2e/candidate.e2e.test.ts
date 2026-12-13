import { execa } from "execa";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, it, expect } from "vitest";
import { computeHash } from "@/core/hash.js";
import { createRegpick } from "@/client.js";
import { readResult } from "../helpers/jsonResult.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const cli = (...args: string[]) => execa(process.execPath, [bin, ...args, "--offline"], { cwd });
const write = (file: string, data: unknown) =>
  writeFile(path.join(cwd, file), JSON.stringify(data));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const item = (name: string, size: number) => ({
  name,
  type: "registry:ui",
  files: [
    { path: name + ".tsx", type: "registry:ui", content: "export const size = " + size + "\n" },
  ],
});
const release = (size: number) => ({
  items: [{ ...item("card", size), registryDependencies: ["icon"] }, item("icon", size)],
});
const args = [
  "update",
  "card",
  "--registry",
  "catalog.json",
  "--candidate",
  "next.json",
  "--merge",
];
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-candidate-"));
  await write("catalog.json", release(14));
  await write("next.json", release(16));
  return () => rm(cwd, { force: true, recursive: true });
});

it("checks an unpublished artifact including dependencies without loading or replacing the installed source", async () => {
  await cli("add", "catalog.json", "card", "--yes");
  await rm(path.join(cwd, "catalog.json"));
  const lock = await read(LOCKFILE_NAME);
  const files = await readdir(cwd);
  const response = await execa(process.execPath, [bin, ...args, "--check", "--json", "--offline"], {
    cwd,
    reject: false,
  });
  expect(response.exitCode).toBe(1);
  const output = readResult(response.stdout);
  expect(output).toMatchObject({
    status: "updates_available",
    candidateId: computeHash(await read("next.json")),
    components: [
      { name: "icon", source: "catalog.json" },
      { name: "card", source: "catalog.json" },
    ],
  });
  expect(output).not.toHaveProperty("planId");
  expect(
    await createRegpick({ cwd, offline: true }).planUpdate({
      components: ["card"],
      registry: "catalog.json",
      candidate: "next.json",
      merge: true,
    }),
  ).toEqual(output);
  expect(await readdir(cwd)).toEqual(files);
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await read("src/card.tsx")).toContain("14");
  await write("next.json", release(14));
  expect(readResult((await cli(...args, "--json", "--check")).stdout)).toMatchObject({
    status: "up_to_date",
    candidateId: computeHash(await read("next.json")),
  });
});

it("scopes candidate shadcn items to the selected namespace and keeps built-in dependencies separate", async () => {
  await write("components.json", {
    aliases: { components: "@/components", utils: "@/lib/utils" },
    registries: { "@team": "team-{name}.json", "@shadcn": "ui-{name}.json" },
  });
  await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
  await write("team-card.json", release(14).items[0]);
  await write("ui-icon.json", item("icon", 14));
  await cli("add", "@team/card", "--yes");
  const check = () =>
    cli("update", "card", "--registry", "@team", "--candidate", "next.json", "--diff", "--json");
  const preview = readResult((await check()).stdout);
  expect(preview.components).toHaveLength(1);
  expect(preview.components[0]).toMatchObject({
    name: "@team/card",
    files: { details: [{ path: "src/components/ui/card.tsx", action: "replace" }] },
  });
  await write("next.json", item("icon", 16));
  await expect(check()).rejects.toThrow(/Missing @team\/card/);
  expect(await read("src/components/ui/card.tsx")).toContain("14");
});

it("rejects candidate writes, remote files, ambiguous scopes and incomplete catalogs", async () => {
  await cli("add", "catalog.json", "card", "--yes");
  await expect(cli(...args, "--yes")).rejects.toThrow(/read-only/);
  await expect(cli("update", "card", "--candidate", "next.json", "--check")).rejects.toThrow(
    /--registry/,
  );
  await expect(
    cli(
      "update",
      "--registry",
      "catalog.json",
      "--candidate",
      "https://example.com/candidate.json",
      "--dry-run",
    ),
  ).rejects.toThrow(/local JSON/);
  await write("next.json", { items: [{ name: "card", url: "https://example.com/card.json" }] });
  await expect(cli(...args, "--check")).rejects.toThrow(/inline file content/);
  await write("next.json", release(16).items[0]);
  await expect(cli(...args, "--check")).rejects.toThrow(/Missing registry dependencies/);
  await write("next.json", { items: [item("card", 16), item("card", 18)] });
  await expect(cli(...args, "--check")).rejects.toThrow(/Duplicate/);
  expect(await read("src/card.tsx")).toContain("14");
}, 12000);
