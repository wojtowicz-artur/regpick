import { execa } from "execa";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK } from "@/domain/models/state.js";
import { interruptAfter } from "../helpers/interrupt.js";

const cli = path.resolve("dist/index.mjs");
let root: string;
let cwd: string;
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const backups = async () => (await readdir(root)).filter((file) => file.endsWith(".bak"));
const invoke = (...args: string[]) =>
  execa(process.execPath, args, {
    cwd,
    reject: false,
    env: { TMPDIR: root, TEMP: root, TMP: root },
  });
const add = [cli, "add", "registry.json", "--all", "--yes", "--overwrite"];
const retry = [cli, "init", "--yes"];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "regpick-failure-"));
  cwd = path.join(root, "project");
  await mkdir(cwd);
  await write("one.ts", "original");
  await write(
    "registry.json",
    JSON.stringify([
      {
        name: "demo",
        files: ["one.ts", "two.ts"].map((target) => ({ path: target, target, content: target })),
      },
    ]),
  );
  return () => rm(root, { force: true, recursive: true });
});

// Inject failures only in a child, after a real backup or replacement has
// reached the filesystem. No quotas, permission changes or sleep-based races.
it.each(["backup full", "file full", "link denied", "journal edited"] as const)(
  "preserves recovery evidence and retries after %s",
  async (scenario) => {
    await write(
      "failure.mjs",
      `
      import fs from "node:fs/promises";
      import path from "node:path";
      import { syncBuiltinESMExports } from "node:module";
      const scenario = ${JSON.stringify(scenario)};
      const { open, link } = fs;
      fs.open = async (file, ...args) => {
        const handle = await open(file, ...args);
        const sync = handle.sync.bind(handle);
        handle.sync = async () => {
          if (file.endsWith(".bak")) {
            if (scenario === "backup full") throw Object.assign(new Error("Disk full"), {code:"ENOSPC"});
            if (scenario === "journal edited") await fs.appendFile("${JOURNAL_NAME}", "\\n");
          }
          if (scenario === "file full" && file.endsWith(".tmp") && (await fs.readFile(file,"utf8")) === "two.ts")
            throw Object.assign(new Error("Disk full"), {code:"ENOSPC"});
          await sync();
        };
        return handle;
      };
      fs.link = async (from, to) => {
        if (scenario === "link denied" && path.basename(to) === "two.ts")
          throw Object.assign(new Error("Permission denied"), {code:"EACCES"});
        await link(from, to);
      };
      syncBuiltinESMExports();
    `,
    );
    const failure = await invoke("--import", "./failure.mjs", ...add);
    expect(failure.exitCode, failure.stderr).toBe(1);
    const pending = await read(JOURNAL_NAME);
    expect(JSON.parse(pending).lastCompletedStep).toBe("write_journal");
    if (scenario === "journal edited") {
      expect(failure.stderr).toContain("Journal changed");
      expect(pending.endsWith("\n")).toBe(true);
    }
    const beforeWrites = scenario === "backup full" || scenario === "journal edited";
    expect(await read("one.ts")).toBe(beforeWrites ? "original" : "one.ts");
    expect(await backups()).toHaveLength(1);
    const files = await readdir(cwd);
    for (const file of ["two.ts", LOCKFILE_NAME, PROJECT_LOCK]) expect(files).not.toContain(file);
    expect(files.filter((file) => file.endsWith(".tmp"))).toEqual([]);
    const recovered = await invoke(...retry);
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    expect(await read("one.ts")).toBe("original");
    expect(await backups()).toEqual([]);
    for (const file of ["two.ts", LOCKFILE_NAME, PROJECT_LOCK, JOURNAL_NAME])
      expect(await readdir(cwd)).not.toContain(file);
  },
  15000,
);

it("preserves committed files and backups if the lockfile changes before cleanup", async () => {
  await write("interrupt.mjs", interruptAfter("commit_lockfile"));
  const stopped = await invoke("--import", "./interrupt.mjs", ...add);
  expect(stopped.exitCode, stopped.stderr).toBe(86);
  const pending = await read(JOURNAL_NAME);
  const committed = await read(LOCKFILE_NAME);
  await write(LOCKFILE_NAME, committed + "\n");
  const failed = await invoke(...retry);
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).toContain("lockfile changed");
  expect(await read(LOCKFILE_NAME)).toBe(committed + "\n");
  expect(await read(JOURNAL_NAME)).toBe(pending);
  expect(await backups()).toHaveLength(1);
  await write(LOCKFILE_NAME, committed);
  const recovered = await invoke(...retry);
  expect(recovered.exitCode, recovered.stderr).toBe(0);
  expect(await read("one.ts")).toBe("one.ts");
  expect(await read("two.ts")).toBe("two.ts");
  expect(await read(LOCKFILE_NAME)).toBe(committed);
  expect(await backups()).toEqual([]);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
}, 15000);

it("rechecks a new file edited after rollback validation and can resume", async () => {
  await write("interrupt.mjs", interruptAfter("commit_files"));
  const stopped = await invoke("--import", "./interrupt.mjs", ...add);
  expect(stopped.exitCode, stopped.stderr).toBe(86);
  const pending = await read(JOURNAL_NAME);
  await write(
    "late.mjs",
    `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      await rename(from, to);
      if (path.basename(to) === "one.ts") await fs.writeFile("two.ts", "editor");
    };
    syncBuiltinESMExports();
  `,
  );
  const failed = await invoke("--import", "./late.mjs", ...retry);
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).toContain("File has changed");
  expect(await read("one.ts")).toBe("original");
  expect(await read("two.ts")).toBe("editor");
  expect(await read(JOURNAL_NAME)).toBe(pending);
  expect(await backups()).toHaveLength(1);
  await write("two.ts", "two.ts");
  const recovered = await invoke(...retry);
  expect(recovered.exitCode, recovered.stderr).toBe(0);
  expect(await read("one.ts")).toBe("original");
  expect(await readdir(cwd)).not.toContain("two.ts");
  expect(await backups()).toEqual([]);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
}, 15000);

it("detects an edit immediately after lockfile publication before clearing backups", async () => {
  await write(
    "late.mjs",
    `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    const link = fs.link;
    fs.link = async (from, to) => {
      await link(from, to);
      if (path.basename(to) === "${LOCKFILE_NAME}") await fs.appendFile(to, "\\n");
    };
    syncBuiltinESMExports();
  `,
  );
  const failed = await invoke("--import", "./late.mjs", ...add);
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).toContain("lockfile changed while writing");
  const edited = await read(LOCKFILE_NAME);
  expect(edited.endsWith("\n")).toBe(true);
  expect(JSON.parse(await read(JOURNAL_NAME)).lastCompletedStep).toBe("commit_lockfile");
  expect(await backups()).toHaveLength(1);
  await write(LOCKFILE_NAME, edited.slice(0, -1));
  const recovered = await invoke(...retry);
  expect(recovered.exitCode, recovered.stderr).toBe(0);
  expect(await read("one.ts")).toBe("one.ts");
  expect(await read("two.ts")).toBe("two.ts");
  expect(await backups()).toEqual([]);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
}, 15000);

// Deliver a real signal while the first replacement is paused. The project
// lock must outlive the rename even when the caller has already cancelled.
it.skipIf(process.platform === "win32").each(["SIGINT", "SIGTERM"] as const)(
  "finishes the active rename and releases the lock on %s",
  async (signal) => {
    await write(
      "signal.mjs",
      `
      import fs from "node:fs/promises";
      import path from "node:path";
      import { syncBuiltinESMExports } from "node:module";
      const { rename } = fs;
      fs.rename = async (from, to) => {
        if (path.basename(to) === "one.ts") {
          await new Promise(resolve => {
            const timeout = setTimeout(() => process.exit(90), 3000);
            process.once("${signal}", () => { clearTimeout(timeout); setImmediate(resolve); });
            process.kill(process.pid, "${signal}");
          });
          await fs.access("${PROJECT_LOCK}");
        }
        await rename(from, to);
      };
      syncBuiltinESMExports();
    `,
    );
    const result = await invoke("--import", "./signal.mjs", ...add);
    expect(result.exitCode, result.stderr).toBe(1);
    expect(result.stderr).toContain("Operation cancelled.");
    expect(await read("one.ts")).toBe("one.ts");
    expect(JSON.parse(await read(JOURNAL_NAME)).lastCompletedStep).toBe("write_journal");
    const files = await readdir(cwd);
    for (const file of ["two.ts", PROJECT_LOCK, LOCKFILE_NAME]) expect(files).not.toContain(file);
    expect(files.filter((file) => file.endsWith(".tmp"))).toEqual([]);
    const recovered = await invoke(...retry);
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    expect(await read("one.ts")).toBe("original");
    expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
    expect(await backups()).toEqual([]);
  },
  15000,
);

it.skipIf(process.platform === "win32")(
  "returns one cancellation result when a JSON source is interrupted",
  async () => {
    await write(
      "regpick.config.mjs",
      `export default { plugins: [{
    type: "source", apiVersion: 1, name: "test", scheme: "fixture", version: "1",
    load: (_, context) => new Promise((_, reject) => {
      const timeout = setTimeout(() => process.exit(90), 3000);
      context.signal.addEventListener("abort", () => { clearTimeout(timeout); reject(context.signal.reason); }, {once: true});
      process.kill(process.pid, "SIGTERM");
    }),
  }] };`,
    );
    const result = await invoke(cli, "list", "fixture://demo", "--json");
    expect(result.exitCode, result.stderr).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      schemaVersion: 1,
      status: "error",
      error: { code: "UserCancelled", message: "Operation cancelled." },
    });
  },
);
