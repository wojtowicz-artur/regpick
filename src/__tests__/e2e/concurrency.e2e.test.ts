import { execa } from "execa";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK } from "@/domain/models/state.js";

const entry = path.resolve("dist/index.mjs");
let cwd: string;
const run = (...args: string[]) => execa("node", [entry, ...args], { cwd });
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, content: string) => writeFile(path.join(cwd, file), content);
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-overlap-"));
  await write(
    "registry.json",
    JSON.stringify({
      items: ["alpha", "beta"].map((name) => ({
        name,
        files: [{ path: name + ".ts", target: name + ".ts", content: name }],
        dependencies: name === "alpha" ? ["demo"] : [],
      })),
    }),
  );
  await write(
    "regpick.mjs",
    `
    export default { plugins: [{
      type: "package-manager", name: "test", lockfiles: [], detect: () => true,
      buildInstallCommands: () => [{command: process.execPath, args: ["pause.cjs"]}],
    }] };`,
  );
  await write(
    "pause.cjs",
    `
    const fs = require("node:fs");
    fs.writeFileSync("ready", "ok");
    setInterval(() => { if (fs.existsSync("continue")) process.exit(0) }, 20);
    setTimeout(() => process.exit(1), 15000);`,
  );
  return () => rm(cwd, { force: true, recursive: true });
});

it("keeps live journals intact, rejects concurrent writers and permits retry", async () => {
  const first = run("add", "registry.json", "alpha", "--yes");
  try {
    await expect.poll(() => read("ready").catch(() => ""), { timeout: 8000 }).toBe("ok");
    const journal = await read(JOURNAL_NAME);
    await run("list", "registry.json");
    await expect(run("add", "registry.json", "beta", "--yes")).rejects.toThrow(
      /Cannot lock project/,
    );
    expect(await read(JOURNAL_NAME)).toEqual(journal);
  } finally {
    await write("continue", "ok");
    await first;
  }
  await run("add", "registry.json", "beta", "--yes");
  expect(Object.keys(JSON.parse(await read(LOCKFILE_NAME)).components)).toEqual(["alpha", "beta"]);
}, 20000);

it("reclaims a dead writer's lock before the next write", async () => {
  await write(
    "regpick.mjs",
    `export default {plugins: [{
    type:"transform",name:"stop",transform(){ process.exit(9) }
  }]}`,
  );
  await expect(run("add", "registry.json", "beta", "--yes")).rejects.toMatchObject({ exitCode: 9 });
  await write("regpick.mjs", "export default {}");
  await run("add", "registry.json", "beta", "--yes");
  expect(await read("beta.ts")).toBe("beta");
  await expect(read(PROJECT_LOCK)).rejects.toMatchObject({ code: "ENOENT" });
}, 10000);
