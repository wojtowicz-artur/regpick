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

function measure(run, verify = (result) => assert.ok(result.ok)) {
  for (let n = 0; n < 3; n++) run();
  const times = [];
  for (let n = 0; n < 9; n++) {
    const start = performance.now();
    const result = run();
    times.push(performance.now() - start);
    verify(result);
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
  const full = () => {
    const result = review.evaluateReadiness(roster, candidateId);
    return { ...result, markdown: review.renderReadinessMarkdown(result) };
  };
  const { markdown, ...report } = full();
  assert.equal(report.ready, size);
  const results = { size, fullMs: measure(full), markdownBytes: Buffer.byteLength(markdown) };
  {
    const evaluate = () => review.evaluateReadiness(roster, candidateId);
    assert.deepEqual(evaluate(), report);
    results.evaluateMs = measure(evaluate);
    results.limitedBytes = Buffer.byteLength(
      review.renderReadinessMarkdown(report, { maxRows: 20 }),
    );
  }
  console.log(JSON.stringify(results));
}

// Measure local evidence collection separately from aggregating CI artifacts.
// Each component has a file, a portable original and one shared source plugin.
function localEvidence(size) {
  const source = "registry.json";
  const components = [];
  const provenance = [];
  const installed = [];
  for (let i = 0; i < size; i++) {
    const name = "widget-" + i;
    const path = "src/" + name + ".ts";
    components.push({
      name,
      source,
      currentVersion: null,
      availableVersion: null,
      files: { created: 0, modified: 1, conflicts: 0, details: [{ path, action: "replace" }] },
    });
    provenance.push({
      source,
      component: name,
      version: null,
      changed: true,
      adapter: "plugin",
      plugins: [{ name: "catalog", type: "source", apiVersion: 1, version: "1" }],
    });
    installed.push({
      name,
      source,
      version: null,
      files: [{ path, status: "clean" }],
      mergeBases: {
        storage: "portable",
        total: 1,
        verified: 1,
        unreadable: 0,
        files: [{ path, status: "verified", head: "matches" }],
      },
    });
  }
  const plan = {
    schemaVersion: 1,
    command: "update",
    status: "updates_available",
    candidateId,
    components,
    provenance,
    externalDependencies: [],
    scope: { components: size, registries: 1 },
    typecheck: { status: "passed", checkedFiles: size, diagnosticCount: 0, diagnostics: [] },
    packages: { dependencies: [], devDependencies: [] },
    skipped: [],
    warnings: [],
  };
  const doctor = {
    schemaVersion: 1,
    command: "doctor",
    status: "ok",
    components: installed,
    issues: [],
    warnings: [],
    mergeBases: {
      ready: true,
      total: size,
      verified: size,
      portable: size,
      committed: size,
      skipped: 0,
      commit: "a".repeat(40),
      lockfile: "matches",
    },
  };
  return () => review.summarizeReadiness(plan, doctor);
}

for (const size of [100, 1000, 10000]) {
  const collect = localEvidence(size);
  const artifact = collect();
  assert.equal(artifact.candidate.writes, size);
  assert.equal(artifact.provenance.plugins.length, 1);
  assert.equal(
    review.evaluateReadiness([{ project: "app", owner: "team", summary: artifact }], candidateId)
      .ready,
    1,
  );
  console.log(
    JSON.stringify({
      components: size,
      collectMs: measure(collect, (result) => assert.deepEqual(result, artifact)),
    }),
  );
}
