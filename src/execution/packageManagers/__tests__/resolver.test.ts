import { Effect } from "effect";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import { resolvePackageManager } from "@/execution/packageManagers/resolver.js";

describe("resolvePackageManager", () => {
  const dummyRuntime = { fs: { existsSync: vi.fn<(path: string) => boolean>() } };

  it("returns configured pm if not auto", async () => {
    const result = await Effect.runPromise(resolvePackageManager("/test", "yarn", dummyRuntime));
    expect(result).toBe("yarn");
  });

  it("detects pnpm via plugin", async () => {
    dummyRuntime.fs.existsSync.mockImplementation((p: string) => {
      return path.basename(p) === "pnpm-lock.yaml";
    });
    const result = await Effect.runPromise(resolvePackageManager("/test", "auto", dummyRuntime));
    expect(result).toBe("pnpm");
  });

  it("detects yarn via plugin", async () => {
    dummyRuntime.fs.existsSync.mockImplementation((p: string) => {
      return path.basename(p) === "yarn.lock";
    });
    const result = await Effect.runPromise(resolvePackageManager("/test", "auto", dummyRuntime));
    expect(result).toBe("yarn");
  });

  it("detects bun via plugin", async () => {
    dummyRuntime.fs.existsSync.mockImplementation((p: string) => {
      return path.basename(p) === "bun.lockb";
    });
    const result = await Effect.runPromise(resolvePackageManager("/test", "auto", dummyRuntime));
    expect(result).toBe("bun");
  });

  it("stops when a custom detector fails instead of selecting another package manager", async () => {
    const result = await Effect.runPromise(
      resolvePackageManager("/test", "auto", dummyRuntime, {
        ...DEFAULT_CONFIG,
        plugins: [
          {
            type: "package-manager",
            apiVersion: 1,
            version: "1",
            name: "broken",
            detect: async () => {
              throw new Error("detection failed");
            },
            buildInstallCommands: () => [],
          },
        ],
      }).pipe(Effect.result),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "PluginError", message: expect.stringContaining("broken") },
    });
  });

  it("falls back to npm if no plugin detects", async () => {
    dummyRuntime.fs.existsSync.mockReturnValue(false);
    const result = await Effect.runPromise(resolvePackageManager("/test", "auto", dummyRuntime));
    expect(result).toBe("npm");
  });
});
