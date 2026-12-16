import { execa } from "execa";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { createRegpick, type RegpickClient, type RegpickResult } from "@/config.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { readResult } from "../helpers/jsonResult.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
let client: RegpickClient;
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (content = "start\nbody\nend\n", dependencies: string[] = []) =>
  write(
    "registry.json",
    JSON.stringify({
      items: [
        {
          name: "button",
          dependencies,
          files: [{ path: "button.ts", target: "button.ts", content }],
        },
        {
          name: "toolbar",
          registryDependencies: ["button"],
          files: [{ path: "bar.ts", target: "bar.ts", content: "bar" }],
        },
      ],
    }),
  );

async function compare(query: Promise<RegpickResult>, args: string[], code = 0) {
  const [result, { exitCode, stdout, stderr }] = await Promise.all([
    query,
    execa(process.execPath, [bin, ...args, "--json"], { cwd, reject: false, timeout: 8000 }),
  ]);
  expect(exitCode, stderr || stdout).toBe(code);
  expect(result).toEqual(readResult(stdout));
  return result;
}

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "regpick sdk "));
  cwd = path.join(root, "project");
  await mkdir(cwd);
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(root, "cache"));
  client = createRegpick({ cwd });
  await write(
    "regpick.config.json",
    JSON.stringify({
      registry: { sources: { ui: "registry.json" } },
      install: { packageManager: "unavailable" },
    }),
  );
  await manifest();
  return async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  };
});

it("uses the same shadcn schema for SDK and CLI checks without resolving project aliases", async () => {
  await write(
    "card.json",
    JSON.stringify({ name: "card", type: "registry:ui", registryDependencies: ["button"] }),
  );
  const checked = await compare(client.validate("card.json", { format: "shadcn" }), [
    "validate",
    "card.json",
    "--format",
    "shadcn",
  ]);
  expect(checked).toMatchObject({ command: "validate", status: "ok", schema: "registry-item" });
  expect(await client.validate("card.json", { format: "custom" } as never)).toMatchObject({
    status: "error",
    error: { code: "ValidationError" },
  });
});

it("shares skip and explicit overwrite policy without preparing add commands", async () => {
  await manifest("incoming", ["react@18"]);
  await write("button.ts", "local");
  await write(
    "regpick.config.json",
    JSON.stringify({
      install: { overwritePolicy: "skip", packageManager: "unavailable" },
    }),
  );
  const input = { registry: "registry.json", components: ["button"] };
  const args = ["add", "registry.json", "button", "--dry-run", "--yes"];
  const skipped = await compare(client.plan(input), args);
  expect(skipped).toMatchObject({
    components: [],
    skipped: ["button.ts"],
    reason: "no_selection",
    packages: { dependencies: [] },
  });
  const replacement = await compare(client.plan({ ...input, overwrite: true }), [
    ...args,
    "--overwrite",
  ]);
  expect(replacement).toMatchObject({
    components: [{ files: { details: [{ action: "replace" }] } }],
    packages: { dependencies: ["react@18"] },
    skipped: [],
  });
  expect(replacement).not.toHaveProperty("planId");
  expect(await read("button.ts")).toBe("local");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("matches registry and add previews without recovery, installation or state changes", async () => {
  await manifest("private code", ["react@18"]);
  await write(JOURNAL_NAME, "pending");
  const original = await readdir(cwd);
  const input = { registry: "ui", components: ["toolbar"] } as const;
  const [list, validation, plan, diff] = await Promise.all([
    compare(client.list(), ["list"]),
    compare(client.validate("ui"), ["validate", "ui"]),
    compare(client.plan(input), ["add", "ui", "toolbar", "--dry-run"]),
    compare(client.plan({ ...input, diff: true }), ["add", "ui", "toolbar", "--diff"]),
  ]);
  expect(list).toMatchObject({
    command: "list",
    components: [{ name: "button" }, { name: "toolbar" }],
  });
  expect(validation).toMatchObject({ status: "ok", componentCount: 2, fileCount: 2 });
  expect(plan).toMatchObject({ status: "preview", packages: { dependencies: ["react@18"] } });
  expect(JSON.stringify(plan)).not.toContain("private code");
  expect(JSON.stringify(diff)).toContain("+private code");
  expect(await readdir(cwd)).toEqual(original);
  expect(await read(JOURNAL_NAME)).toBe("pending");
}, 15000);

it("shares merge bases and absolute registry selection across project aliases", async () => {
  const alias = path.join(path.dirname(cwd), "alias");
  await symlink(cwd, alias, "junction");
  await execa(
    process.execPath,
    [bin, "add", "ui", "button", "--yes", "--save-base", "--cwd", alias],
    { cwd },
  );
  await write("button.ts", "custom\nbody\nend\n");
  await manifest("start\nbody\nnew\n");
  const registry = path.join(alias, "registry.json");
  const aliased = createRegpick({ cwd: alias });
  const result = await compare(
    aliased.planUpdate({ registry, merge: true }),
    ["update", "--registry", registry, "--merge", "--check"],
    1,
  );
  expect(result).toMatchObject({ components: [{ files: { conflicts: 0, modified: 1 } }] });
  expect(await aliased.planRemoval({ registry, components: ["button"] })).toEqual(
    await client.planRemoval({ registry: "ui", components: ["button"] }),
  );
});

it("uses the CLI's snapshots, filters, saved bases and removal safeguards", async () => {
  await execa(process.execPath, [bin, "add", "ui", "toolbar", "--yes", "--save-base"], { cwd });
  const clean = await compare(client.planUpdate(), ["update", "--check"]);
  expect(clean.status).toBe("up_to_date");
  expect(clean).not.toHaveProperty("provenance");
  expect(
    await compare(client.planUpdate({ explain: true }), ["update", "--explain"]),
  ).toMatchObject({ provenance: expect.any(Array) });
  const lock = await read(LOCKFILE_NAME);
  const customized = "custom\nbody\nend\n";
  await write("button.ts", customized);
  await manifest("start\nbody\nnew\n");
  await write(JOURNAL_NAME, "pending");
  const [status, doctor, update, removal, blocked] = await Promise.all([
    compare(client.status(), ["status"]),
    compare(client.doctor(), ["doctor"], 1),
    compare(
      client.planUpdate({
        registry: "ui",
        components: ["button"],
        exclude: ["toolbar"],
        merge: true,
        diff: true,
      }),
      ["update", "button", "--registry", "ui", "--exclude", "toolbar", "--merge", "--diff"],
    ),
    compare(client.planRemoval({ registry: "ui", components: ["toolbar", "button"] }), [
      "remove",
      "toolbar",
      "button",
      "--registry",
      "ui",
      "--dry-run",
    ]),
    compare(client.planRemoval({ components: ["button"] }), ["remove", "button", "--dry-run"], 1),
  ]);
  expect(status).toMatchObject({ command: "status", status: "issues_found" });
  expect(doctor).toMatchObject({ command: "doctor", issues: [{ code: "pending_operation" }] });
  expect(update).toMatchObject({
    status: "updates_available",
    components: [
      {
        name: "button",
        files: { details: [{ action: "merge", diff: expect.stringContaining("+new") }] },
      },
    ],
  });
  expect(removal).toMatchObject({
    status: "preview",
    components: expect.arrayContaining([
      expect.objectContaining({
        name: "button",
        files: [{ action: "keep_modified", path: "button.ts" }],
      }),
    ]),
  });
  expect(blocked).toMatchObject({
    status: "error",
    error: { details: { dependents: [{ name: "toolbar", dependency: "button" }] } },
  });
  expect(await read("button.ts")).toBe(customized);
  expect(await read("bar.ts")).toBe("bar");
  expect(await read(LOCKFILE_NAME)).toBe(lock);
  expect(await read(JOURNAL_NAME)).toBe("pending");
}, 20000);

it("returns public errors, including the package requirements that caused the conflict", async () => {
  await manifest("example", ["react@18"]);
  await write("package.json", JSON.stringify({ dependencies: { react: "19" } }));
  const result = await compare(
    client.plan({ registry: "ui", components: ["button"] }),
    ["add", "ui", "button", "--dry-run"],
    1,
  );
  expect(result).toMatchObject({
    status: "error",
    error: {
      code: "ValidationError",
      details: { conflicts: [{ package: "react", declared: "19" }] },
    },
  });
  const unknown = await compare(client.list("missing.json"), ["list", "missing.json"], 1);
  expect(unknown).toMatchObject({ status: "error", error: { code: "RegistryError" } });
  expect(JSON.stringify(unknown)).not.toMatch(/stack|cause|node_modules/);
});

it("rejects malformed or mutating options from untyped callers", async () => {
  expect(() => createRegpick({ cwd: " " })).toThrow(TypeError);
  // @ts-expect-error Fail closed on a misspelled network policy.
  expect(() => createRegpick({ offine: true })).toThrow(TypeError);
  // @ts-expect-error Booleans must not be coerced.
  expect(() => createRegpick({ offline: "false" })).toThrow(TypeError);
  // @ts-expect-error Only accept real signals.
  expect(() => createRegpick({ signal: {} })).toThrow(TypeError);
  const before = await readdir(cwd);
  const errors = await Promise.all([
    client.plan({ registry: "ui", components: [] }),
    client.planUpdate({ components: [] }),
    client.planRemoval({ components: [""] }),
    client.validate(" "),
    client.planUpdate({ components: ["button"], exclude: ["button"] }),
    client.planUpdate({ merge: true, overwrite: true }),
    // @ts-expect-error JavaScript callers cannot opt into writes.
    client.plan({ registry: "ui", components: ["button"], dryRun: false }),
    // @ts-expect-error A query cannot override the project.
    client.planUpdate({ cwd: "." }),
    // @ts-expect-error Removing a component is only possible with the CLI.
    client.planRemoval({ components: ["button"], yes: true }),
  ]);
  for (const result of errors)
    expect(result).toMatchObject({
      schemaVersion: 1,
      status: "error",
      error: { code: "ValidationError" },
    });
  expect(await readdir(cwd)).toEqual(before);
});

it("keeps projects independent when requests overlap", async () => {
  const other = path.join(path.dirname(cwd), "other");
  await mkdir(other);
  const options = { cwd: other };
  const empty = createRegpick(options);
  options.cwd = cwd;
  const [found, missing] = await Promise.all([client.list(), empty.list()]);
  expect(found).toMatchObject({ command: "list", status: "ok" });
  expect(missing).toMatchObject({ status: "error", error: { code: "ValidationError" } });
});

it("captures the selection, flags and exclusions before the first await", async () => {
  const request = { registry: "ui", components: ["button"], diff: false };
  const first = client.plan(request);
  request.components[0] = "toolbar";
  request.diff = true;
  const second = client.plan(request);
  request.registry = "unknown";
  const [button, toolbar] = await Promise.all([first, second]);
  expect(button).toMatchObject({ command: "add", components: [{ name: "button" }] });
  expect(JSON.stringify(button)).not.toContain("diff");
  expect(toolbar).toMatchObject({
    command: "add",
    components: [{ name: "button" }, { name: "toolbar" }],
  });
  expect(JSON.stringify(toolbar)).toContain("+bar");

  await execa(process.execPath, [bin, "add", "ui", "toolbar", "--yes"], { cwd });
  await manifest("changed upstream");
  const components = ["toolbar"];
  const exclude = ["button"];
  const update = client.planUpdate({ components, exclude });
  const removal = client.planRemoval({ components });
  components[0] = "button";
  exclude.length = 0;
  expect(await update).toMatchObject({ status: "up_to_date" });
  expect(await removal).toMatchObject({ command: "remove", components: [{ name: "toolbar" }] });
});

it("keeps invalid options invalid if they are deleted immediately after a call", async () => {
  const input = { registry: "ui", components: ["button"], dryRun: false };
  const pending = client.plan(input);
  Reflect.deleteProperty(input, "dryRun");
  expect(await pending).toMatchObject({ status: "error", error: { code: "ValidationError" } });
});

it("cancels a pending registry read without affecting other clients or falling back to HTTP offline", async () => {
  const controller = new AbortController();
  const active = createRegpick({ cwd, signal: controller.signal });
  const offline = createRegpick({ cwd, offline: true });
  let calls = 0;
  const server = createServer((request, response) => {
    calls++;
    if (request.url === "/pending.json") return controller.abort();
    response.setHeader("cache-control", "max-age=300");
    response.end(JSON.stringify({ items: [{ name: "icon", files: [] }] }));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing TCP address");
    const origin = "http://127.0.0.1:" + address.port;
    const url = origin + "/registry.json";
    const [aborted, live] = await Promise.all([
      active.list(origin + "/pending.json"),
      client.list(url),
    ]);
    const cancelled = { status: "error", error: { code: "UserCancelled" } };
    expect(aborted).toMatchObject(cancelled);
    expect(await active.status()).toMatchObject(cancelled);
    expect(live).toMatchObject({ status: "ok", components: [{ name: "icon" }] });
    expect(await offline.list(url)).toMatchObject({
      status: "error",
      error: { message: expect.stringContaining("offline copy") },
    });
    expect(calls).toBe(2);
    await execa(process.execPath, [bin, "list", url, "--cache"], { cwd });
    expect(await offline.list(url)).toEqual(live);
    expect(calls).toBe(3);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}, 15000);
