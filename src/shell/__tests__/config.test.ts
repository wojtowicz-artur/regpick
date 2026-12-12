import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_CONFIG,
  readConfig,
  writeConfig,
  writeDefaultConfig,
} from "@/shell/config/index.js";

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

  it("reads regpick.json and merges with defaults", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "regpick-"));
    try {
      const custom = {
        registry: { sources: { testreg: "./r" } },
        install: { overwritePolicy: "overwrite" },
      };
      await fs.writeFile(path.join(tmp, "regpick.json"), JSON.stringify(custom), "utf8");

      const { config, configPath } = await Effect.runPromise(readConfig(tmp));

      expect(configPath).not.toBeNull();
      expect(configPath?.endsWith("regpick.json")).toBe(true);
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
      await fs.writeFile(path.join(tmp, "regpick.json"), JSON.stringify(custom), "utf8");

      // create nested folder and run readConfig from there
      const nested = path.join(tmp, "a", "b", "c");
      await fs.mkdir(nested, { recursive: true });

      const { config, configPath } = await Effect.runPromise(readConfig(nested));

      expect(configPath).not.toBeNull();
      expect(
        configPath?.endsWith(path.join(path.basename(tmp), "regpick.json")) ||
          configPath?.endsWith("regpick.json"),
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
      const written = await Effect.runPromise(writeDefaultConfig(cwd));
      expect(written.filePath).toBe(path.join(cwd, "regpick.config." + extension));
      const loaded = await Effect.runPromise(readConfig(cwd));
      expect(loaded).toEqual({ config: DEFAULT_CONFIG, configPath: written.filePath });
      const second = await Effect.runPromise(writeDefaultConfig(cwd));
      expect(second).toEqual({ filePath: written.filePath, written: false });
    },
  );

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
    const parent = path.join(cwd, "regpick.json");
    const text = '{"install":{"overwritePolicy":"skip"}}';
    await fs.writeFile(parent, text);
    const child = path.join(cwd, "child");
    await fs.mkdir(child);
    expect((await Effect.runPromise(readConfig(child))).config.install.overwritePolicy).toBe(
      "skip",
    );
    const result = await Effect.runPromise(writeDefaultConfig(child, { overwrite: true }));
    expect(path.dirname(result.filePath)).toBe(child);
    expect(await fs.readFile(parent, "utf8")).toBe(text);
  });

  it.each([{ install: { overwritePolicy: null } }, { registries: {} }])(
    "reports invalid source fields before merging defaults",
    async (input) => {
      const file = path.join(cwd, "regpick.config.json");
      await fs.writeFile(file, JSON.stringify(input));
      const result = await Effect.runPromise(Effect.either(readConfig(cwd)));
      expect(result).toMatchObject({
        _tag: "Left",
        left: { _tag: "ConfigError", message: expect.stringContaining(file) },
      });
    },
  );

  it("escapes quotes and slashes in generated JavaScript", async () => {
    const aliases = { 'some"prefix': "C:\\icons\\new" };
    const custom = { ...DEFAULT_CONFIG, resolve: { ...DEFAULT_CONFIG.resolve, aliases } };
    await Effect.runPromise(writeConfig(cwd, custom));
    expect((await Effect.runPromise(readConfig(cwd))).config.resolve.aliases).toEqual(aliases);
  });
});
