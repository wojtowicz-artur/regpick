import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import { generateConfigCode } from "../generator.js";
import { readConfig } from "../loader.js";
import { InitConfigLive } from "../init.js";
import { InitConfigPort } from "../port.js";

const prepare = (cwd: string) =>
  Effect.runPromise(
    Effect.flatMap(InitConfigPort, (service) => service.prepare(cwd)).pipe(
      Effect.provide(InitConfigLive),
      Effect.provide(createNodeFileSystemLive()),
    ),
  );

describe("readConfig", () => {
  it("returns defaults and null path when no config exists", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-"));
    try {
      const { config, configPath } = await Effect.runPromise(readConfig(tmp));
      expect(configPath).toBeNull();
      expect(config).toHaveProperty("registry");
      expect(config).toHaveProperty("resolve");
      expect(config.registry.preferManifestTarget).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("reads regpick.config.json and merges with defaults", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-"));
    try {
      const custom = {
        registry: { sources: { testreg: "./r" } },
        install: { overwritePolicy: "overwrite" },
      };
      await fs.writeFile(path.join(tmp, "regpick.config.json"), JSON.stringify(custom), "utf8");

      const { config, configPath } = await Effect.runPromise(readConfig(tmp));

      expect(configPath).not.toBeNull();
      expect(configPath?.endsWith("regpick.config.json")).toBe(true);
      expect(config.registry.sources.testreg).toBe("./r");
      expect(config.install.overwritePolicy).toBe("overwrite");
      expect(config.resolve.targets).toBeDefined();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("finds config in parent directory when run from nested dir", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-"));
    try {
      // write config in parent
      const custom = { registry: { sources: { parentreg: "./pr" } } };
      await fs.writeFile(path.join(tmp, "regpick.config.json"), JSON.stringify(custom), "utf8");

      // create nested folder and run readConfig from there
      const nested = path.join(tmp, "a", "b", "c");
      await fs.mkdir(nested, { recursive: true });

      const { config, configPath } = await Effect.runPromise(readConfig(nested));

      expect(configPath).not.toBeNull();
      expect(
        configPath?.endsWith(path.join(path.basename(tmp), "regpick.config.json")) ||
          configPath?.endsWith("regpick.config.json"),
      ).toBe(true);
      expect(config.registry.sources.parentreg).toBe("./pr");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("config discovery and initialization", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-discovery-"));
    return () => fs.rm(cwd, { force: true, recursive: true });
  });

  it.each(["mjs", "ts", "cjs"])(
    "round-trips an initialized %s config without a local package",
    async (extension) => {
      if (extension === "ts") await fs.writeFile(path.join(cwd, "tsconfig.json"), "{}");
      if (extension === "cjs")
        await fs.writeFile(path.join(cwd, "package.json"), '{"type":"commonjs"}');
      const written = await prepare(cwd);
      expect(written.exists).toBe(false);
      await Effect.runPromise(written.write);
      expect(written.filePath).toBe(path.join(cwd, "regpick.config." + extension));
      const loaded = await Effect.runPromise(readConfig(cwd));
      expect(loaded).toEqual({ config: DEFAULT_CONFIG, configPath: written.filePath });
      const second = await prepare(cwd);
      expect(second).toMatchObject({ filePath: written.filePath, exists: true });
    },
  );

  it.each([
    "regpick.json",
    "regpick.mjs",
    "regpick.ts",
    "regpick.js",
    "regpick.cjs",
    ".regpickrc",
    "regpickrc.json",
    ".regpickrc.ts",
    "regpickrc.cjs",
    "regpick",
    "regpick.config",
  ])("blocks retired %s before running child modules or preparing init", async (name) => {
    const file = path.join(cwd, name);
    const raw = 'throw new Error("executed")';
    await fs.writeFile(file, raw);
    const child = path.join(cwd, "child");
    await fs.mkdir(child);
    await fs.writeFile(path.join(child, "regpick.config.mjs"), raw);
    await expect(Effect.runPromise(readConfig(child))).rejects.toThrow(
      /Unsupported config.*regpick.config/,
    );
    await expect(prepare(cwd)).rejects.toThrow(/Unsupported config/);
    expect(await fs.readFile(file, "utf8")).toBe(raw);
  });

  it("rejects ambiguous local modules before evaluating them", async () => {
    await fs.writeFile(path.join(cwd, "regpick.config.mjs"), 'throw new Error("executed")');
    await fs.writeFile(path.join(cwd, "regpick.config.json"), "{}");
    await expect(Effect.runPromise(readConfig(cwd))).rejects.toThrow(/Multiple local/);
    await expect(prepare(cwd)).rejects.toThrow(/Multiple local/);
  });

  it("protects edits made after init prepared a replacement", async () => {
    const file = path.join(cwd, "regpick.config.json");
    await fs.writeFile(file, "{}");
    const plan = await prepare(cwd);
    await fs.writeFile(file, "changed");
    await expect(Effect.runPromise(plan.write)).rejects.toThrow(/Failed to write/);
    expect(await fs.readFile(file, "utf8")).toBe("changed");
  });

  it("merges regpick.config.json with package.json and built-in mappings", async () => {
    const file = path.join(cwd, "regpick.config.json");
    await fs.writeFile(
      file,
      JSON.stringify({
        registry: { sources: { ui: "./ui" } },
        resolve: { targets: { icon: "./icons" } },
      }),
    );
    await fs.writeFile(
      path.join(cwd, "package.json"),
      JSON.stringify({
        regpick: { registry: { sources: { ui: "./fallback", remote: "https://example.com" } } },
      }),
    );
    const { config, configPath } = await Effect.runPromise(readConfig(cwd));
    expect(configPath).toBe(file);
    expect(config.registry.sources).toEqual({ ui: "./ui", remote: "https://example.com" });
    expect(config.resolve.targets).toEqual({ ...DEFAULT_CONFIG.resolve.targets, icon: "./icons" });
  });

  it("inherits parent settings but never overwrites the parent on init", async () => {
    const parent = path.join(cwd, "regpick.config.json");
    const text = '{"install":{"overwritePolicy":"skip"}}';
    await fs.writeFile(parent, text);
    const child = path.join(cwd, "child");
    await fs.mkdir(child);
    expect((await Effect.runPromise(readConfig(child))).config.install.overwritePolicy).toBe(
      "skip",
    );
    const result = await prepare(child);
    await Effect.runPromise(result.write);
    expect(path.dirname(result.filePath)).toBe(child);
    expect(await fs.readFile(parent, "utf8")).toBe(text);
  });

  it.each([{ install: { overwritePolicy: null } }, { registries: {} }])(
    "reports invalid source fields before merging defaults",
    async (input) => {
      const file = path.join(cwd, "regpick.config.json");
      await fs.writeFile(file, JSON.stringify(input));
      const result = await Effect.runPromise(Effect.result(readConfig(cwd)));
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ConfigError", message: expect.stringContaining(file) },
      });
    },
  );

  it("escapes quotes and slashes in generated JavaScript", async () => {
    const aliases = { 'some"prefix': "C:\\icons\\new" };
    const custom = { ...DEFAULT_CONFIG, resolve: { ...DEFAULT_CONFIG.resolve, aliases } };
    await fs.writeFile(path.join(cwd, "regpick.config.mjs"), generateConfigCode(custom, "mjs"));
    expect((await Effect.runPromise(readConfig(cwd))).config.resolve.aliases).toEqual(aliases);
  });

  it("does not replace a new file created after discovery", async () => {
    const target = await prepare(cwd);
    await fs.writeFile(target.filePath, "created elsewhere");
    await expect(Effect.runPromise(target.write)).rejects.toThrow(/changed during review/);
    expect(await fs.readFile(target.filePath, "utf8")).toBe("created elsewhere");
  });

  it("refuses to overwrite either file if a second config appears", async () => {
    const original = path.join(cwd, "regpick.config.json");
    await fs.writeFile(original, "broken");
    const target = await prepare(cwd);
    const other = path.join(cwd, "regpick.config.mjs");
    await fs.writeFile(other, "created elsewhere");
    await expect(Effect.runPromise(target.write)).rejects.toThrow(/Multiple local/);
    expect(await fs.readFile(original, "utf8")).toBe("broken");
    expect(await fs.readFile(other, "utf8")).toBe("created elsewhere");
  });
});

describe("configuration evidence before merging", () => {
  it.each([
    ["regpick.config.json", '{"install":{"overwritePolicy":"skip","overwritePolicy":"overwrite"}}'],
    ["regpick.config.json", String.raw`{"registry":{"sources":{"ui":"one","u\u0069":"two"}}}`],
    ["regpick.config.json", '{"plugins":[],"plugins":[]}'],
    ["package.json", '{"regpick":{},"regpick":{}}'],
    [
      "package.json",
      String.raw`{"regpick":{"install":{"packageManager":"npm","package\u004danager":"pnpm"}}}`,
    ],
    [
      "regpick.config.json",
      Buffer.concat([
        Buffer.from('{"registry":{"sources":{"ui":"'),
        Buffer.from([255]),
        Buffer.from('"}}}'),
      ]),
    ],
  ] as const)("rejects ambiguous or invalid JSON from %s", async (name, raw) => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-json-"));
    try {
      const file = path.join(cwd, name);
      await fs.writeFile(file, raw);
      const child = path.join(cwd, "child");
      await fs.mkdir(child);
      await fs.writeFile(
        path.join(child, "regpick.config.json"),
        '{"install":{"overwritePolicy":"prompt"}}',
      );
      const result = await Effect.runPromise(Effect.result(readConfig(child)));
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ConfigError", message: expect.stringContaining("unique keys") },
      });
      expect(await fs.readFile(file)).toEqual(Buffer.from(raw));
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  });

  it("limits the package key check to Regpick settings", async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-package-"));
    try {
      await fs.writeFile(
        path.join(cwd, "package.json"),
        '{"other":{"key":1,"key":2},"regpick":{"install":{"overwritePolicy":"skip"}}}',
      );
      expect((await Effect.runPromise(readConfig(cwd))).config.install.overwritePolicy).toBe(
        "skip",
      );
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  });
});
