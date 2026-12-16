import assert from "node:assert/strict";
import { test } from "vitest";
import { validatePull, validateRelease } from "./queue.mjs";

const repo = { full_name: "akariworks-dev/regpick" };
const pr = {
  state: "open",
  draft: false,
  head: { repo, sha: "head" },
  base: { repo, ref: "main", sha: "merge" },
};
const release = {
  parents: [{ sha: "merge" }],
  commit: { message: "chore: release v0.79.0" },
  files: ["CHANGELOG.md", "package-lock.json", "package.json"].map((filename) => ({ filename })),
};
test("allow only the release and its verified first parent as PR base", () => {
  validateRelease(release, "merge", "0.79.0");
  const check = (changes) => validatePull({ ...pr, ...changes }, "head", "release", "merge");
  check({});
  check({ base: { ...pr.base, sha: "release" } });
  for (const change of [
    { base: { ...pr.base, sha: "older" } },
    { base: { ...pr.base, ref: "feature" } },
    { head: { repo, sha: "moved" } },
    { draft: true },
    { state: "closed" },
  ])
    assert.throws(() => check(change));
});
test("reject unrelated history, other versions and source changes", () => {
  for (const change of [
    { parents: [] },
    { parents: [{ sha: "other" }] },
    { commit: { message: "chore: release v0.80.0" } },
    { files: [...release.files, { filename: "src/index.ts" }] },
  ])
    assert.throws(() => validateRelease({ ...release, ...change }, "merge", "0.79.0"));
});
