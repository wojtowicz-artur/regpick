import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createProjectCache } from "@/execution/cache.js";
import { readCached } from "../cache.js";

let home: string;
let cache: ReturnType<typeof createProjectCache>;
const url = "https://registry.test/button.json";
const request = (offline = false) =>
  readCached(cache, url, new AbortController().signal, offline, (text) => text);
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "regpick-http-cache-"));
  vi.stubEnv("REGPICK_CACHE_DIR", home);
  cache = createProjectCache(path.join(home, "project"));
  return () => rm(home, { force: true, recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses Last-Modified alone, respects Age and evicts a forbidden resource", async () => {
  const modified = "Wed, 21 Oct 2015 07:28:00 GMT";
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("old", {
        headers: { "last-modified": modified, age: "120", "cache-control": "max-age=60" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(new Response("private", { status: 403 }));
  vi.stubGlobal("fetch", get);
  expect(await request()).toBe("old");
  expect(await request()).toBe("old");
  expect(get.mock.calls[1][1].headers.get("if-modified-since")).toBe(modified);
  expect(get.mock.calls[1][1].headers.has("if-none-match")).toBe(false);
  // The 304 renews max-age. Only the next stale read reaches the server.
  expect(await request()).toBe("old");
  expect(get).toHaveBeenCalledTimes(2);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
  await expect(request()).rejects.toThrow("HTTP 403");
  await expect(request(true)).rejects.toThrow("offline copy");
  expect(get).toHaveBeenCalledTimes(3);
});

it.each(["*", "Authorization", "Cookie"])("skips response variants for Vary %s", async (vary) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("value", { headers: { vary } })));
  expect(await request()).toBe("value");
  expect(await cache.list()).toEqual([]);
});

it("does not silently fall back to stale data when the network fails", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response("previous"))
    .mockRejectedValueOnce(new Error("network down"));
  vi.stubGlobal("fetch", get);
  expect(await request()).toBe("previous");
  await expect(request()).rejects.toThrow("network down");
  expect(await request(true)).toBe("previous");
  expect(get).toHaveBeenCalledTimes(2);
});

it("binds checksums to the original key, even if a file is copied over a different entry", async () => {
  await cache.write("http", url, "one");
  const [first] = await cache.list();
  await cache.write("http", url + "?other", "two");
  const second = (await cache.list()).find((value) => value.name !== first.name)!;
  const parent = path.join(home, "regpick");
  const dir = path.join(parent, (await readdir(parent))[0]);
  await copyFile(path.join(dir, first.name), path.join(dir, second.name));
  expect(await cache.read("http", url + "?other")).toBeUndefined();
  expect(await cache.read("http", url)).toBe("one");
  await expect(cache.clean(["../unrelated"])).rejects.toThrow(/Invalid cache entry/);
});

it("does not silently write to another location for a relative cache directory", () => {
  vi.stubEnv("REGPICK_CACHE_DIR", "./other");
  expect(() => createProjectCache(home)).toThrow(/absolute path/);
});

it("never follows a symlinked cache directory during reads, writes or cleanup", async () => {
  const other = path.join(home, "other");
  await mkdir(other);
  await writeFile(path.join(other, "keep"), "unchanged");
  await symlink(other, path.join(home, "regpick"), "junction");
  await expect(cache.list()).rejects.toThrow(/private cache directory/);
  await expect(cache.write("http", url, "unsafe")).rejects.toThrow(/private cache directory/);
  await expect(cache.clean([])).rejects.toThrow(/private cache directory/);
  expect(await readdir(other)).toEqual(["keep"]);
});

it.each(["max-age=1e5", "max-age=0, max-age=3600", "max-age", "max-age=60=0"])(
  "treats ambiguous or invalid freshness as stale (%s)",
  async (policy) => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("old", {
          headers: {
            "cache-control": policy,
            expires: new Date(Date.now() + 300000).toUTCString(),
          },
        }),
      )
      .mockResolvedValueOnce(new Response("new"));
    vi.stubGlobal("fetch", get);
    expect(await request()).toBe("old");
    expect(await request()).toBe("new");
    expect(get).toHaveBeenCalledTimes(2);
  },
);

it("does not revive a stale body when the server returns a different ETag with 304", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response("old", { headers: { etag: '"old"' } }))
    .mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag: '"different"' } }))
    .mockResolvedValueOnce(new Response("new"));
  vi.stubGlobal("fetch", get);
  expect(await request()).toBe("old");
  await expect(request()).rejects.toThrow("HTTP 304");
  await expect(request(true)).rejects.toThrow("offline copy");
  expect(await request()).toBe("new");
  expect(get.mock.calls[2][1].headers.has("if-none-match")).toBe(false);
});

it("accepts weak validation of the same ETag and retains a quoted max-age", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response("old", { headers: { etag: '"same"' } }))
    .mockResolvedValueOnce(
      new Response(null, {
        status: 304,
        headers: { etag: 'W/"same"', "cache-control": 'max-age="60"' },
      }),
    );
  vi.stubGlobal("fetch", get);
  expect(await request()).toBe("old");
  expect(await request()).toBe("old");
  expect(await request()).toBe("old");
  expect(get).toHaveBeenCalledTimes(2);
});

it("replaces a malformed JSON body from an older cache without sending its validators", async () => {
  await cache.write(
    "http",
    url,
    JSON.stringify({
      text: "not JSON",
      policy: "max-age=300",
      etag: '"old"',
      modified: null,
      freshUntil: Date.now() + 300000,
    }),
  );
  const get = vi.fn().mockResolvedValueOnce(Response.json({ items: [] }));
  vi.stubGlobal("fetch", get);
  const read = (offline: boolean) =>
    readCached(cache, url, new AbortController().signal, offline, JSON.parse);
  await expect(read(true)).rejects.toThrow("offline copy");
  expect(get).not.toHaveBeenCalled();
  expect(await read(false)).toEqual({ items: [] });
  expect(get.mock.calls[0][1].headers.has("if-none-match")).toBe(false);
  expect(await read(true)).toEqual({ items: [] });
  expect(get).toHaveBeenCalledOnce();
});
