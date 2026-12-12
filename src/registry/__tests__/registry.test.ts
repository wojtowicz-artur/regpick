import { Effect, Result } from "effect";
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
    Effect.runPromise(Effect.result(RegistryService.loadManifest(src)));
  const loadFileContent = (file: RegistryFile, item: RegistryItem) =>
    Effect.runPromise(Effect.result(RegistryService.loadFileContent(file, item)));

  it("should fetch HTTP registry using HttpRegistryAdapter", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [{ name: "btn" }] }));
    const result = await loadManifest("https://ui.shadcn.test/registry.json");
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) {
      expect(result.success.items[0].name).toBe("btn");
    }
  });

  it("should load a registry from a local json file using FileRegistryAdapter", async () => {
    mockFs.readFile.mockResolvedValueOnce(
      JSON.stringify({
        items: [{ name: "local-btn" }],
      }),
    );

    const result = await loadManifest("file:///abs/path/local.json");
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) {
      expect(result.success.items[0].name).toBe("local-btn");
    }
  });

  it("loads a single shadcn item and resolves its relative file URL", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({
          name: "button",
          type: "registry:component",
          files: [{ path: "button.ts", url: "./src/button.ts" }],
        }),
      )
      .mockResolvedValueOnce(new Response("button content"));
    const manifest = await Effect.runPromise(RegistryService.loadManifest("shadcn://button.json"));
    expect(fetch).toHaveBeenNthCalledWith(1, "https://ui.shadcn.com/r/button.json");
    const [item] = manifest.items;
    expect(item.name).toBe("button");
    const result = await Effect.runPromise(RegistryService.loadFileContent(item.files[0], item));
    expect(result).toBe("button content");
    expect(fetch).toHaveBeenNthCalledWith(2, "https://ui.shadcn.com/r/src/button.ts");
  });

  it("decodes a local file URL and reads UTF-8 bytes from the adapter", async () => {
    mockFs.readFile.mockResolvedValueOnce(
      new TextEncoder().encode(JSON.stringify([{ name: "próba", files: [] }])),
    );
    const manifest = await Effect.runPromise(
      RegistryService.loadManifest("file:///my%20registry/catalog.json"),
    );
    expect(mockFs.readFile).toHaveBeenCalledWith(
      path.resolve("/my registry/catalog.json"),
      "utf-8",
    );
    expect(manifest.items[0].name).toBe("próba");
  });

  it("reports invalid JSON shapes instead of listing an empty registry", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: "invalid" }));
    const result = await loadManifest("https://registry.test/index.json");
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "RegistryError", message: expect.stringContaining("Unsupported manifest") },
    });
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
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) {
      expect(result.success).toBe("remote-content");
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
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) {
      expect(result.success).toBe("local-content");
      // Check if it got resolved
      expect(mockFs.readFile).toHaveBeenCalledWith(path.resolve("/abs/path", "utils.ts"), "utf-8");
    }
  });
});

it("resolves remote references relative to their own manifests and refuses a switch to local files", async () => {
  const getJson = vi
    .fn()
    .mockResolvedValueOnce({ items: [{ name: "button", href: "./items/card.json" }] })
    .mockResolvedValueOnce({ name: "card", files: [{ path: "./card.ts" }] })
    .mockResolvedValueOnce({ items: [{ path: "file:///local.json" }] });
  const getText = vi.fn().mockResolvedValueOnce("remote source");
  const service = createRegistryService([new HttpRegistryAdapter()], {
    cwd: "/",
    http: { getText, getJson },
    fs: { readFile: vi.fn(), stat: vi.fn(), readdir: vi.fn(), existsSync: vi.fn() },
  });
  const url = "https://registry.test/index.json";
  const {
    items: [button],
  } = await Effect.runPromise(service.loadManifest(url));
  expect(button.name).toBe("button");
  expect(await Effect.runPromise(service.loadFileContent(button.files[0], button))).toBe(
    "remote source",
  );
  expect(getJson.mock.calls.map(([url]) => url)).toEqual([
    url,
    "https://registry.test/items/card.json",
  ]);
  await expect(
    Effect.runPromise(
      service.loadFileContent({ ...button.files[0], url: "file:///local.ts" }, button),
    ),
  ).rejects.toThrow(/HTTP\(S\)/);
  expect(getText.mock.calls).toEqual([["https://registry.test/items/card.ts"]]);
  await expect(Effect.runPromise(service.loadManifest(url))).rejects.toThrow(/HTTP\(S\)/);
});
