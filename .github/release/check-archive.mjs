import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { attach, audit, checksum, filename } from "./archive.mjs";

const version = "0.72.0";
const data = Buffer.from("tested package");
const file = filename(version);
const root = "https://github.com/akariworks-dev/regpick/releases/download/v0.72.0/";
const npm = "https://registry.npmjs.org/regpick";
const tarball = npm + "/-/" + file;
const integrity = "sha512-" + createHash("sha512").update(data).digest("base64");
const responses = {
  [root + file]: data,
  [root + "SHA256SUMS"]: Buffer.from(checksum(version, data)),
  [npm + "/" + version]: Buffer.from(JSON.stringify({name:"regpick", version, dist:{integrity, tarball}})),
  [tarball]: data,
};
const get = async url => {
  assert.ok(Object.hasOwn(responses, url), url);
  return responses[url];
};

test("historical checks use exact versions and reject unexpected input", async () => {
  await audit(version, get);
  for (const invalid of ["latest", "0.72.0/../", "v0.72.0", "00.72.0", "-f"]) {
    assert.throws(() => filename(invalid));
  }
});

test("reject changed release, checksum, registry metadata or tarball", async () => {
  for (const target of Object.keys(responses)) {
    await assert.rejects(audit(version, url => url === target ? Buffer.from("{}") : get(url)));
  }
});

test("only missing assets are attached after verification, never overwritten", async t => {
  const dir = await mkdtemp(join(tmpdir(), "regpick-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  await writeFile(join(dir, file), data);
  const assets = [];
  const uploads = [];
  function gh(command, tag, ...args) {
    assert.equal(tag, "v" + version);
    if (command === "view") return JSON.stringify({tagName:tag, isDraft:false, assets});
    assert.equal(command, "upload");
    uploads.push(args);
  }
  await attach(version, dir, gh, get);
  assets.push({name:file});
  await attach(version, dir, gh, get);
  assets.push({name:"SHA256SUMS"});
  await attach(version, dir, gh, get);
  for (const target of [root + file, tarball]) {
    await assert.rejects(attach(version, dir, gh, url => url === target ? Buffer.from("different") : get(url)));
  }
  const sums = join(dir, "SHA256SUMS");
  assert.deepEqual(uploads, [[join(dir, file), sums], [sums]]);
});
