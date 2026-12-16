import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { audit, filename } from "./archive.mjs";

const repo = "akariworks-dev/regpick";
const run = (bin, ...args) =>
  execFileSync(bin, args, {
    encoding: "utf8",
    timeout: 45000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const api = (path, ...args) => JSON.parse(run("gh", "api", "repos/" + repo + "/" + path, ...args));

export function validateRelease(commit, parent, version) {
  assert.deepEqual(
    commit.parents.map((p) => p.sha),
    [parent],
  );
  assert.equal(commit.commit.message.split("\n")[0], "chore: release v" + version);
  assert.deepEqual(commit.files.map((f) => f.filename).sort(), [
    "CHANGELOG.md",
    "package-lock.json",
    "package.json",
  ]);
}

export function validatePull(pr, head, release, parent) {
  assert.equal(pr.state, "open");
  assert.equal(pr.draft, false);
  assert.equal(pr.head.repo.full_name, repo);
  assert.equal(pr.head.sha, head);
  assert.equal(pr.base.repo.full_name, repo);
  assert.equal(pr.base.ref, "main");
  // Automatic retargeting can retain the merge SHA from before the release bump.
  assert.ok([release, parent].includes(pr.base.sha), "Unexpected PR base " + pr.base.sha);
}

async function waitForRelease(parent, minor) {
  const version = "0." + minor + ".0";
  const deadline = Date.now() + 30 * 60_000;
  console.log(new Date(), "Waiting for", version, "after", parent);
  while (Date.now() < deadline) {
    const main = api("git/ref/heads/main").object.sha;
    if (main !== parent) {
      validateRelease(api("commits/" + main), parent, version);
      const latest = run(
        "npm",
        "view",
        "regpick@latest",
        "version",
        "--registry=https://registry.npmjs.org",
        "--prefer-online",
        "--fetch-retries=1",
      );
      assert.ok(
        [version, "0." + (minor - 1) + ".0"].includes(latest),
        "Unexpected npm latest " + latest,
      );
      if (latest === version) {
        const release = api("releases?per_page=5").find(
          (r) => !r.draft && !r.prerelease && r.tag_name === "v" + version,
        );
        if (
          release &&
          [filename(version), "SHA256SUMS"].every((name) =>
            release.assets.some((a) => a.name === name && a.state === "uploaded" && a.size > 0),
          )
        ) {
          assert.equal(api("commits/v" + version).sha, main);
          await audit(version);
          console.log(new Date(), "Verified", version, main);
          return main;
        }
      }
    }
    await sleep(20000);
  }
  throw Error("Publication timeout " + version);
}

async function queue() {
  const [start, firstPR, parent, ...heads] = process.argv.slice(2);
  assert.match(start, /^\d+$/);
  assert.match(firstPR, /^[1-9]\d*$/);
  let nextPR = Number(firstPR);
  for (const sha of [parent, ...heads]) assert.match(sha, /^[a-f0-9]{40}$/);
  let merge = parent;
  let minor = Number(start);
  for (const head of heads) {
    const release = await waitForRelease(merge, minor);
    const number = nextPR++;
    const path = "pulls/" + number;
    validatePull(api(path), head, release, merge);
    assert.equal(api("git/ref/heads/main").object.sha, release);
    const result = api(
      path + "/merge",
      "-X",
      "PUT",
      "-f",
      "merge_method=merge",
      "-f",
      "sha=" + head,
    );
    assert.equal(result.merged, true);
    console.log(new Date(), "Merged", number, result.sha);
    assert.deepEqual(
      api("commits/" + result.sha).parents.map((p) => p.sha),
      [release, head],
    );
    merge = result.sha;
    minor++;
  }
  await waitForRelease(merge, minor);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await queue();
