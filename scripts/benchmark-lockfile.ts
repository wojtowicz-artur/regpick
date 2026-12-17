// Warm reads through the production service. No CLI startup, asset scans or writes in the sample.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { computeHash } from "../src/core/hash.js";
import { LOCKFILE_NAME } from "../src/domain/models/state.js";
import { type RegpickLockfile } from "../src/execution/lockfile/schema.js";
import { LockfileReader, LockfileReaderLive } from "../src/execution/lockfile/reader.js";

function fixture(size: number, resources: "files" | "css" | "json"): RegpickLockfile {
  const components: RegpickLockfile["components"] = {};
  const hash = computeHash("export {}");
  for (let i = 0; i < size; i++) {
    const name = "item" + i;
    components[name] = {
      name,
      source: "registry.json",
      installedAt: "before",
      files: [{ path: name + ".ts", hash }],
      ...(resources !== "files" && {
        cssVariables: [
          { path: "theme.css", selector: ":root", name: "--" + name, value: "8px", managed: true },
        ],
      }),
      ...(resources === "json" && {
        jsonProperties: [{ path: "tokens.json", pointer: "/" + name, value: i, managed: true }],
      }),
    };
  }
  return { lockfileVersion: 5, components };
}

const root = await mkdtemp(join(tmpdir(), "regpick-lock-bench-"));
try {
  const reader = await Effect.runPromise(LockfileReader.pipe(Effect.provide(LockfileReaderLive)));
  for (const size of [1000, 5000, 10000]) {
    for (const resources of ["files", "css", "json"] as const) {
      const expected = fixture(size, resources);
      const text = JSON.stringify(expected, null, 2);
      await writeFile(join(root, LOCKFILE_NAME), text);
      const hash = computeHash(text);
      const read = () => Effect.runPromise(reader.read(root));
      assert.deepEqual(await read(), { value: expected, hash });
      const samples: number[] = [];
      for (let i = 0; i < 7; i++) {
        const start = performance.now();
        const result = await read();
        samples.push(performance.now() - start);
        assert.equal(result.hash, hash);
        assert.ok(result.value);
        assert.equal(Object.keys(result.value.components).length, size);
      }
      console.log(
        JSON.stringify({
          version: expected.lockfileVersion,
          resources,
          size,
          bytes: Buffer.byteLength(text),
          medianMs: +samples.sort((a, b) => a - b)[3].toFixed(2),
        }),
      );
    }
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
