import { execa } from "execa";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (version: string, dependencies: string[] = []) =>
  write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          type: "registry:component",
          version,
          dependencies,
          files: [
            { path: "button.ts", target: "button.ts", content: "private source " + version + "\n" },
          ],
        },
      ],
    }),
  );
const install = () =>
  execa(process.execPath, [bin, "add", "registry.json", "button", "--yes"], { cwd });
const json = async (args: string[], expectedCode = 0) => {
  const { stdout, stderr, exitCode } = await execa(process.execPath, [bin, ...args, "--json"], {
    cwd,
    reject: false,
    timeout: 8000,
  });
  expect(exitCode, stderr || stdout).toBe(expectedCode);
  return readResult(stdout);
};

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-json-"));
  await manifest("1.0.0");
  return () => rm(cwd, { recursive: true, force: true });
});

it("reads its own version without loading user configuration or recovering a transaction", async () => {
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  await write("package.json", '{"version":"9.9.9"}');
  await write("regpick.mjs", 'throw new Error("unexpected config access")');
  await write(JOURNAL_NAME, "pending");
  const before = await readdir(cwd);
  expect(await json(["--version"])).toEqual({ schemaVersion: 1, status: "version", version });
  expect((await execa(process.execPath, [bin, "-v"], { cwd })).stdout).toBe(version);
  expect((await json(["add", "registry.json", "button", "--yes", "--version"], 1)).status).toBe(
    "error",
  );
  expect(await readdir(cwd)).toEqual(before);
  expect(await read(JOURNAL_NAME)).toBe("pending");
});

it("returns machine-readable help without opening a registry", async () => {
  expect(await json(["--help"])).toMatchObject({
    status: "help",
    usage: expect.stringContaining("--json"),
  });
});

it("lists an alias without exposing source code or mixing console messages into JSON", async () => {
  await write(
    "regpick.mjs",
    'console.log("diagnostic"); export default {registry:{sources:{ui:"registry.json"}}}',
  );
  const output = await json(["list", "ui"]);
  expect(output).toEqual({
    schemaVersion: 1,
    command: "list",
    status: "ok",
    source: "registry.json",
    components: [{ name: "button", type: "registry:component", version: "1.0.0" }],
  });
});

it("previews packages and skipped files without recovery, installation or config prompts", async () => {
  await manifest("1.0.0", ["react@18"]);
  await write(
    "regpick.json",
    JSON.stringify({ install: { overwritePolicy: "skip", packageManager: "unavailable" } }),
  );
  await write(JOURNAL_NAME, "unchanged");
  const before = await readdir(cwd);
  const preview = await json(["add", "registry.json", "button", "--dry-run"]);
  expect(preview).toMatchObject({
    command: "add",
    status: "preview",
    packages: { dependencies: ["react@18"] },
    components: [
      {
        name: "button",
        currentVersion: null,
        availableVersion: "1.0.0",
        files: {
          created: 1,
          modified: 0,
          conflicts: 0,
          details: [{ path: "button.ts", action: "create" }],
        },
      },
    ],
  });
  expect(JSON.stringify(preview)).not.toContain("private source");
  expect(await readdir(cwd)).toEqual(before);
  await write("button.ts", "local");
  expect(await json(["add", "registry.json", "--all", "--diff"])).toMatchObject({
    status: "preview",
    components: [],
    skipped: ["button.ts"],
    packages: { dependencies: [] },
  });
  expect(await read(JOURNAL_NAME)).toBe("unchanged");
});

it("reports local file states and returns doctor findings as data with exit code 1", async () => {
  await manifest("1.0.0", ["react@18", "clsx"]);
  await write("package.json", JSON.stringify({ dependencies: { react: "18", clsx: "2" } }));
  await install();
  await write("regpick.mjs", 'throw new Error("should not load config")');
  await write("button.ts", "local edit");
  expect(await json(["status"])).toMatchObject({
    command: "status",
    status: "ok",
    issues: [],
    components: [
      {
        name: "button",
        source: "registry.json",
        version: "1.0.0",
        files: [{ path: "button.ts", status: "modified" }],
      },
    ],
  });
  expect(await json(["doctor"])).toMatchObject({ command: "doctor", status: "ok", issues: [] });
  await rm(path.join(cwd, "button.ts"));
  await write("package.json", JSON.stringify({ dependencies: { react: "^19" } }));
  await write(JOURNAL_NAME, "pending");
  const result = await json(["doctor"], 1);
  expect(result).toMatchObject({
    status: "issues_found",
    issues: [
      { code: "pending_operation", path: JOURNAL_NAME },
      { code: "missing_file", path: "button.ts", component: { name: "button" } },
      {
        code: "dependency_conflict",
        package: "react",
        declared: "^19",
        requirements: [{ component: "button", version: "18" }],
      },
      { code: "missing_package", spec: "clsx" },
    ],
  });
  expect((await json(["status"])).status).toBe("issues_found");
  expect(await read(JOURNAL_NAME)).toBe("pending");
}, 15000);

it("distinguishes no updates, pending conflicts, explicit patches and registry errors", async () => {
  const check = ["update", "--check"];
  expect(await json(check)).toMatchObject({
    status: "up_to_date",
    components: [],
    reason: "no_components",
    scope: { components: 0, registries: 0 },
  });
  await install();
  expect(await json(check)).toMatchObject({
    status: "up_to_date",
    components: [],
    reason: "no_updates",
    scope: { components: 1, registries: 1 },
  });
  const original = await read(LOCKFILE_NAME);
  await manifest("1.1.0");
  await write("button.ts", "local secret\n");
  const result = await json(check, 1);
  expect(result).toMatchObject({
    status: "updates_available",
    components: [
      {
        name: "button",
        currentVersion: "1.0.0",
        availableVersion: "1.1.0",
        files: {
          conflicts: 1,
          details: [{ action: "conflict", path: "button.ts" }],
        },
      },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/local secret|private source/);
  const diff = await json(["update", "--diff"]);
  expect(diff.components[0].files.details[0].diff).toContain(
    "-local secret\n+private source 1.1.0",
  );
  await rm(path.join(cwd, "registry.json"));
  const failure = await json(check, 1);
  expect(failure).toMatchObject({ status: "error", error: { code: "RegistryError" } });
  expect(failure.error.message).not.toMatch(/FiberFailure|node_modules|\n +at /);
  expect(await read("button.ts")).toBe("local secret\n");
  expect(await read(LOCKFILE_NAME)).toBe(original);
}, 20000);

it("retains dependency requirements on preview failures", async () => {
  await manifest("1", ["react@18"]);
  await write("package.json", JSON.stringify({ dependencies: { react: "19" } }));
  const result = await json(["add", "registry.json", "button", "--dry-run"], 1);
  expect(result).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: {
        conflicts: [
          {
            package: "react",
            reason: "incompatible",
            declared: "19",
            requirements: [{ component: "button", version: "18" }],
          },
        ],
      },
    },
  });
});

it.each(
  [
    ["add", "registry.json", "--dry-run"],
    ["add", "registry.json", "button", "--yes"],
    ["update", "--yes"],
    ["list"],
    ["status", "--typo"],
    ["pack", "."],
    ["init", "--yes"],
  ].map((args) => ({ args })),
)(
  "rejects interactive, malformed or mutating input $args with one JSON error",
  async ({ args }) => {
    const result = await json(args, 1);
    expect(result).toMatchObject({
      status: "error",
      error: { code: "ValidationError", message: expect.any(String) },
    });
    expect(await readdir(cwd)).toEqual(["registry.json"]);
  },
);

it("shows only the selected command's flags and safe follow-up previews", async () => {
  await write("regpick.mjs", 'throw new Error("Help loaded config")');
  const track = await json(["--cwd", ".", "track", "--help"]);
  expect(track.usage).toContain("--from <install-commit>");
  expect(track.usage).toContain("track @shadcn/button --diff");
  expect(track.usage).not.toContain("--overwrite");
  expect(track.usage).not.toContain("--candidate");
  const update = await json(["update", "-h"]);
  expect(update.usage).toContain("--expect-plan");
  expect(update.usage).toContain("regpick doctor");
  expect(update.usage).toContain("--check exits 1");
  expect(update.usage).not.toContain("--from");
  const doctor = await json(["doctor", "--help"]);
  expect(doctor.usage).not.toContain("--diff");
  expect(doctor.usage).not.toContain("--portable");
  expect(doctor.usage).toContain("package declarations");
});

it("opens the starter guide without loading project configuration or recovering writes", async () => {
  await write("regpick.mjs", 'throw new Error("unexpected config access")');
  await write(JOURNAL_NAME, "pending");
  expect(await json(["help", "start"])).toMatchObject({
    status: "help",
    usage: expect.stringContaining("preview track"),
  });
  expect(await read(JOURNAL_NAME)).toBe("pending");
});

it("keeps preview results and project files identical to dry runs even with --yes", async () => {
  const compare = async (...args: string[]) => {
    expect(await json(["preview", ...args, "--yes"])).toEqual(
      await json(["--dry-run", ...args, "--yes"]),
    );
  };
  await compare("add", "registry.json", "button");
  expect(await readdir(cwd)).toEqual(["registry.json"]);
  await install();
  const lock = await read(LOCKFILE_NAME);
  const original = await read("button.ts");
  await compare("track", "registry.json", "button");
  await manifest("2.0.0");
  await compare("update");
  await compare("remove", "button");
  expect(await read(LOCKFILE_NAME)).toEqual(lock);
  expect(await read("button.ts")).toEqual(original);
});
