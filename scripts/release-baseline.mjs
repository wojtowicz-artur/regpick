import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";

const digests = new Map([
  ["0.44.0", "a27c636eec3feef443a20e4614b943f880be411209e7065813e09a061da4db06"],
  ["0.59.0", "02997afa66648d40662c2eb74697616c6ea79e8e807f27cdb644077c30f4508c"],
  ["0.72.0", "e132e25d4b9ccd5dec6f06b07fc31c1a11fa9f4471400f225c9e9adfdd3c5c14"],
]);
const verified = new Map();

// npm can reuse its local cache. Verify the original digest before extraction.
export async function releaseBaseline(version) {
  const sha256 = digests.get(version);
  assert.ok(sha256, "Missing digest for regpick@" + version);
  if (verified.has(version)) return verified.get(version);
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
    verified.set(version, archive);
    return archive;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
