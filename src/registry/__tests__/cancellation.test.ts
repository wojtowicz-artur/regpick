import { Cause, Effect, Exit } from "effect";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { registryLayer } from "@/registryLayer.js";
import { RegistryPort } from "../port.js";

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-interrupt-"));
  return () => rm(cwd, { force: true, recursive: true });
});
afterEach(() => vi.unstubAllGlobals());

const url = "https://example.test/registry.json";
function load(source: string, signal?: AbortSignal) {
  return Effect.runPromiseExit(
    Effect.flatMap(RegistryPort, (registry) =>
      registry.loadManifest(source, { indexOnly: true }),
    ).pipe(Effect.provide(registryLayer({ cwd })), Effect.provide(createNodeFileSystemLive())),
    { signal },
  );
}

it.each([url, "@team/button", "fixture://button"])(
  "interrupts the underlying request for %s without a separate CLI signal",
  async (source) => {
    await writeFile(
      path.join(cwd, "components.json"),
      JSON.stringify({
        registries: { "@team": "https://example.test/{name}.json" },
      }),
    );
    if (source.startsWith("fixture:"))
      await writeFile(
        path.join(cwd, "regpick.config.mjs"),
        `export default { plugins: [{
        type: "source", apiVersion: 1, version: "1.0.0", scheme: "fixture", name: "test",
        load: (_, ctx) => ctx.getText("${url}")
      }] };`,
      );
    const cancel = new AbortController();
    let request: AbortSignal | undefined;
    vi.stubGlobal("fetch", (_url: string, options: { signal: AbortSignal }) => {
      request = options.signal;
      queueMicrotask(() => cancel.abort());
      return new Promise<Response>((_, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), {
          once: true,
        });
      });
    });
    const exit = await load(source, cancel.signal);
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    expect(request?.aborted).toBe(true);
  },
);

it.each(["native", "shadcn"])("cancels sibling reads after a %s item fails", async (kind) => {
  await writeFile(
    path.join(cwd, "components.json"),
    JSON.stringify({
      registries: { "@team": "https://example.test/{name}.json" },
    }),
  );
  const started = Promise.withResolvers<void>();
  let sibling: AbortSignal | undefined;
  vi.stubGlobal("fetch", async (target: string, { signal }: { signal: AbortSignal }) => {
    if (target === url)
      return Response.json({ items: [{ href: "slow.json" }, { href: "failed.json" }] });
    if (target.endsWith("/failed.json")) {
      await started.promise;
      return new Response(null, { status: 503 });
    }
    sibling = signal;
    started.resolve();
    return new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const exit = await Effect.runPromiseExit(
    Effect.flatMap(RegistryPort, (service) =>
      service.loadManifest(kind === "native" ? url : "@team", {
        names: ["slow", "failed"],
        indexOnly: true,
      }),
    ).pipe(Effect.provide(registryLayer({ cwd })), Effect.provide(createNodeFileSystemLive())),
  );
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
    _tag: "RegistryError",
    message: expect.stringContaining("HTTP 503"),
  });
  expect(sibling?.aborted).toBe(true);
});
