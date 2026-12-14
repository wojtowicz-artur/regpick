import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";

// npm can reuse its local cache. Verify the original digest before extraction.
export async function releaseBaseline(version, sha256) {
  const dir = await mkdtemp(join(tmpdir(), "regpick-baseline-"));
  try {
    await execa("npm", [
      "pack",
      "regpick@" + version,
      "--prefer-offline",
      "--ignore-scripts",
      "--registry=https://registry.npmjs.org/",
      "--pack-destination",
      dir,
    ]);
    const archive = await readFile(join(dir, "regpick-" + version + ".tgz"));
    assert.equal(
      createHash("sha256").update(archive).digest("hex"),
      sha256,
      "Unexpected SHA-256 for regpick@" + version,
    );
    return archive;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
