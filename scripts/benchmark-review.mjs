// Run after npm run build. Optional first argument points to an earlier review.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const review = await import(
  process.argv[2] ? pathToFileURL(resolve(process.argv[2])).href : "regpick/review"
);
const digest = (value) => createHash("sha256").update(String(value)).digest("hex");
const candidateId = digest("candidate");
const revisions = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: digest(i), revision: digest("v" + i) }));
const summary = {
  version: 4,
  bases: "ready",
  typecheck: "passed",
  candidate: {
    version: 3,
    outcome: "merge",
    candidateId,
    scope: { components: 9, registries: 2 },
    components: 1,
    writes: 1,
    merges: 1,
    conflicts: 0,
    missingBases: 0,
    detached: 0,
    packages: 0,
    warnings: 0,
    doctor: { status: "ok", issues: 0, warnings: 0 },
    externalDependencies: revisions(8),
  },
  provenance: { version: 1, plugins: revisions(4) },
};

function measure(run) {
  for (let n = 0; n < 3; n++) run();
  const times = [];
  for (let n = 0; n < 9; n++) {
    const start = performance.now();
    const result = run();
    times.push(performance.now() - start);
    assert.ok(result.ok);
  }
  return Number(times.sort((a, b) => a - b)[4].toFixed(2));
}
for (const size of [100, 1000, 10000]) {
  // Each project has its own JSON artifact. Parsing and disk IO are outside the timed region.
  const roster = Array.from({ length: size }, (_, i) => ({
    project: "App " + i,
    owner: "Team " + (i % 20),
    profile: "Profile " + (i % 5),
    summary: structuredClone(summary),
  }));
  const full = () => review.reviewReadiness(roster, candidateId);
  const { markdown, ...report } = full();
  assert.equal(report.ready, size);
  const results = { size, fullMs: measure(full), markdownBytes: Buffer.byteLength(markdown) };
  if (review.evaluateReadiness) {
    const evaluate = () => review.evaluateReadiness(roster, candidateId);
    assert.deepEqual(evaluate(), report);
    results.evaluateMs = measure(evaluate);
    results.limitedBytes = Buffer.byteLength(
      review.renderReadinessMarkdown(report, { maxRows: 20 }),
    );
  }
  console.log(JSON.stringify(results));
}
