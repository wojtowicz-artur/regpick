import { Effect, Either } from "effect";
import type { RegistryFile, RegistryItem } from "@/domain/models/registry.js";
import type { AdapterContext } from "@/sdk/RegistryAdapter.js";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRegistryService } from "../service.js";
import {
  ShadcnRegistryAdapter,
  HttpRegistryAdapter,
  FileRegistryAdapter,
  DirectoryRegistryAdapter,
} from "../adapters/index.js";

vi.stubGlobal("fetch", vi.fn());

describe("RegistryService (Infra Adapters)", () => {
  const mockFs = {
    existsSync: vi.fn(() => true),
    readFile: vi.fn<AdapterContext["fs"]["readFile"]>(),
    stat: vi.fn<AdapterContext["fs"]["stat"]>(),
    readdir: vi.fn<AdapterContext["fs"]["readdir"]>(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockHttp = {
    getJson: async <T>(url: string) => {
      const res = await fetch(url);
      return res.json() as Promise<T>;
    },
    getText: async (url: string) => {
      const res = await fetch(url);
      return res.text();
    },
  };

  const adapterCtx = {
    cwd: "/",
    fs: mockFs,
    http: mockHttp,
  };

  const RegistryService = createRegistryService(
    [
      new ShadcnRegistryAdapter(),
      new HttpRegistryAdapter(),
      new FileRegistryAdapter(),
      new DirectoryRegistryAdapter(),
    ],
    adapterCtx,
  );

  const loadManifest = (src: string) =>
    Effect.runPromise(Effect.either(RegistryService.loadManifest(src)));
  const loadFileContent = (file: RegistryFile, item: RegistryItem) =>
    Effect.runPromise(Effect.either(RegistryService.loadFileContent(file, item)));

  it("should fetch HTTP registry using HttpRegistryAdapter", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [{ name: "btn" }] }));
    const result = await loadManifest("https://ui.shadcn.test/registry.json");
    expect(Either.isRight(result)).toBe(true);
    if (Either.isRight(result)) {
      expect(result.right.items[0].name).toBe("btn");
    }
  });

  it("should load a registry from a local json file using FileRegistryAdapter", async () => {
    mockFs.readFile.mockResolvedValueOnce(
      JSON.stringify({
        items: [{ name: "local-btn" }],
      }),
    );

    const result = await loadManifest("file:///abs/path/local.json");
    expect(Either.isRight(result)).toBe(true);
    if (Either.isRight(result)) {
      expect(result.right.items[0].name).toBe("local-btn");
    }
  });

  it("should fetch file content over HTTP", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("remote-content"));
    const item = {
      name: "comp",
      type: "registry:ui",
      files: [],
      sourceMeta: { originalSource: "https://test.com/registry.json" },
    };
    const file = { url: "https://test.com/utils.ts", path: "utils.ts" };

    const result = await loadFileContent(file, item);
    expect(Either.isRight(result)).toBe(true);
    if (Either.isRight(result)) {
      expect(result.right).toBe("remote-content");
    }
  });

  it("should read local file content correctly", async () => {
    mockFs.readFile.mockResolvedValueOnce("local-content");

    const item = {
      name: "comp",
      type: "registry:ui",
      files: [],
      sourceMeta: { originalSource: "file:///abs/path/registry.json" },
    };
    const file = { path: "utils.ts" };

    const result = await loadFileContent(file, item);
    expect(Either.isRight(result)).toBe(true);
    if (Either.isRight(result)) {
      expect(result.right).toBe("local-content");
      // Check if it got resolved
      expect(mockFs.readFile).toHaveBeenCalledWith(path.resolve("/abs/path", "utils.ts"), "utf-8");
    }
  });
});
