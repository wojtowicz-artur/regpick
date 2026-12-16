import path from "node:path";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { FileSystemError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { inspectTargets } from "../targets.js";

const cwd = path.resolve("fixture");
const files = Array.from({ length: 19 }, (_, i) => i + ".ts");
const info = (resolved: string) =>
  Effect.succeed({ resolved, exists: true, regular: true, mode: 420 });
const fail = (message: string) => Effect.fail(new FileSystemError({ message }));

function inspect(targets: string[], overrides: Partial<typeof FileSystemPort.Service>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystemPort;
      return yield* inspectTargets(
        cwd,
        targets,
        Effect.succeed(false),
        targets.map((id) => ({ id, content: "new" })),
      ).pipe(Effect.provideService(FileSystemPort, { ...fs, inspectPath: info, ...overrides }));
    }).pipe(Effect.provide(createNodeFileSystemLive())),
  );
}

it("bounds concurrent reads and keeps snapshots, checks and backups in target order", async () => {
  let active = 0,
    peak = 0;
  const result = await inspect(files, {
    readFile: (file) =>
      Effect.promise(async () => {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, file.endsWith("0.ts") ? 10 : 1));
        active--;
        return path.basename(file);
      }),
  });
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(8);
  expect([...result.snapshots.keys()]).toEqual(files);
  expect(result.checked.map((entry) => entry.expectedHash)).toEqual(
    files.map((file) => computeHash(file)),
  );
  expect(result.backups.map((entry) => entry.path)).toEqual(files);
});

it("reports the earliest target error even if a later read fails first", async () => {
  await expect(
    inspect(files, {
      readFile: (file) =>
        path.basename(file) === "0.ts" ? Effect.delay(fail("first read"), 10) : fail("later read"),
    }),
  ).rejects.toThrow("first read");
});

it("reports policy failures before later metadata failures and never reads content", async () => {
  let reads = 0;
  await expect(
    inspect([".git/config", "bad.ts"], {
      inspectPath: (file) => (file.endsWith("bad.ts") ? fail("later failure") : info(file)),
      readFile: () => {
        reads++;
        return Effect.succeed("");
      },
    }),
  ).rejects.toThrow("Protected Git metadata");
  expect(reads).toBe(0);
});

it("detects aliases across batches before reading files", async () => {
  const targets = [...files, "alias.ts"];
  await expect(
    inspect(targets, {
      inspectPath: (file) => info(file.endsWith("alias.ts") ? path.resolve(cwd, files[0]) : file),
    }),
  ).rejects.toThrow("Multiple registry files");
});
