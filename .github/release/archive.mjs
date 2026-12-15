import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const repo = "akariworks-dev/regpick";
const npm = "https://registry.npmjs.org/regpick";
const digest = (data, hash, format) => createHash(hash).update(data).digest(format);

export function filename(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return "regpick-" + version + ".tgz";
}

export function checksum(version, data) {
  return digest(data, "sha256", "hex") + "  " + filename(version) + "\n";
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error(url + " returned HTTP " + response.status);
  return Buffer.from(await response.arrayBuffer());
}

export async function verify(version, data, sums, get = download) {
  const file = filename(version);
  assert.equal(sums, checksum(version, data), "SHA256SUMS mismatch for " + file);
  const pkg = JSON.parse(await get(npm + "/" + version));
  assert.equal(pkg.name, "regpick");
  assert.equal(pkg.version, version);
  const url = npm + "/-/" + file;
  assert.equal(pkg.dist.tarball, url);
  assert.equal(pkg.dist.integrity, "sha512-" + digest(data, "sha512", "base64"), "npm integrity mismatch");
  assert.ok(data.equals(await get(url)), "npm download differs from " + file);
}

export async function audit(version, get = download) {
  const file = filename(version);
  const root = "https://github.com/" + repo + "/releases/download/v" + version + "/";
  const data = await get(root + file);
  await verify(version, data, (await get(root + "SHA256SUMS")).toString(), get);
}

// Re-running after a partial upload may add missing assets, never replace them.
function github(...args) {
  return execFileSync("gh", ["release", ...args, "--repo", repo], { encoding: "utf8" });
}

export async function attach(version, dir, gh = github, get = download) {
  const file = filename(version);
  const tag = "v" + version;
  const data = await readFile(join(dir, file));
  const sums = checksum(version, data);
  await verify(version, data, sums, get);
  const release = JSON.parse(gh("view", tag, "--json", "tagName,isDraft,assets"));
  assert.equal(release.tagName, tag);
  assert.equal(release.isDraft, false);
  await writeFile(join(dir, "SHA256SUMS"), sums);
  const missing = [];
  for (const [name, bytes] of [[file, data], ["SHA256SUMS", Buffer.from(sums)]]) {
    if (release.assets.some(asset => asset.name === name)) {
      const existing = await get("https://github.com/" + repo + "/releases/download/" + tag + "/" + name);
      assert.ok(bytes.equals(existing), "Refusing to overwrite " + name);
    } else {
      missing.push(join(dir, name));
    }
  }
  if (missing.length) gh("upload", tag, ...missing);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, version, dir] = process.argv.slice(2);
  if (command === "audit") await audit(version);
  else if (command === "attach") await attach(version, dir);
  else throw Error("Expected audit VERSION or attach VERSION DIRECTORY");
  console.log("Verified " + filename(version) + " against npm (" + command + ").");
}
