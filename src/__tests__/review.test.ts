import { it, expect } from "vitest";
import { reviewTable, summarizeProject, summarizeUpdate } from "@/review.js";

const current = {
  schemaVersion: 1,
  command: "update",
  status: "up_to_date",
  reason: "no_updates",
  components: [],
  skipped: [],
  packages: { dependencies: [], devDependencies: [] },
  warnings: [],
};
const row = { project: "web", owner: "Team", summary: summarizeUpdate(current) };
const digest = "a".repeat(64);

it("fails closed on absent, contradictory or incompatible project responses", () => {
  expect(reviewTable([row])).toMatchObject({ ok: true, current: 1, assessed: 1 });
  expect(reviewTable([])).toMatchObject({ ok: false, assessed: 0 });
  for (const input of [
    null,
    undefined,
    {},
    { ...current, schemaVersion: 9 },
    { ...current, reason: "no_components" },
    { ...current, reason: "no_selection" },
    { ...current, planId: digest },
    { ...current, packages: { dependencies: ["react"], devDependencies: [] } },
    { ...current, command: "add" },
  ])
    expect(reviewTable([{ ...row, summary: summarizeUpdate(input) }])).toMatchObject({
      ok: false,
      assessed: 0,
    });
  const unknown = reviewTable([
    row,
    { project: "broken", owner: "Nobody" },
    { project: "invalid", owner: "Ops", summary: { ...row.summary, conflicts: 1 } },
  ]);
  expect(unknown).toMatchObject({ total: 3, assessed: 1, ok: false });
  expect(unknown.markdown).toContain("Not assessed");
  expect(() => reviewTable([row, row])).toThrow(/unique/);
});

it("does not pass on mismatched candidates even if each project is independently current", () => {
  const first = { ...row, summary: summarizeUpdate({ ...current, candidateId: digest }) };
  const second = {
    ...row,
    project: "docs",
    summary: summarizeUpdate({ ...current, candidateId: "b".repeat(64) }),
  };
  expect(reviewTable([first], digest).ok).toBe(true);
  expect(reviewTable([row], digest).ok).toBe(false);
  expect(reviewTable([first, second])).toMatchObject({ ok: false, assessed: 0 });
  expect(reviewTable([first, second], digest)).toMatchObject({ ok: false, assessed: 1 });
  expect(() => reviewTable([first], "invalid")).toThrow(/SHA-256/);
});

it("drops source, registry credentials, diffs, package specs and arbitrary error text", () => {
  const secret = "private-never-send";
  const result = {
    schemaVersion: 1,
    command: "update",
    skipped: [],
    warnings: [],
    status: "updates_available",
    components: [
      {
        name: secret,
        source: "https://example.com?token=" + secret,
        currentVersion: null,
        availableVersion: null,
        files: {
          created: 0,
          modified: 0,
          conflicts: 1,
          details: [{ path: secret, action: "conflict", diff: secret, mergeIssue: "overlap" }],
        },
      },
    ],
    packages: { dependencies: [secret], devDependencies: [] },
  };
  const summary = summarizeUpdate(result);
  expect(summary).toMatchObject({ outcome: "conflict", conflicts: 1, packages: 1 });
  expect(JSON.stringify(summary)).not.toContain(secret);
  const error = summarizeUpdate({ schemaVersion: 1, status: "error", error: { message: secret } });
  expect(error.outcome).toBe("failed");
  expect(JSON.stringify(error)).not.toContain(secret);
  const report = reviewTable([
    { project: "bad|project\n<script>", owner: "`[link](https://bad) @everyone", summary },
  ]);
  expect(report.markdown).not.toMatch(/<script>|\[link\]|bad\|project|https:/);
  expect(report.markdown.split("\n").filter((line) => line.startsWith("|"))).toHaveLength(3);
});

const healthy = {
  schemaVersion: 1,
  command: "doctor",
  status: "ok",
  issues: [],
  warnings: [],
  components: [
    {
      name: "private-name",
      version: null,
      source: "private-url",
      files: [{ path: "private-path", status: "modified" }],
    },
  ],
};
const complete = { ...row, summary: summarizeProject(current, healthy) };

it("requires both checks in project reviews and keeps update-only clients compatible", () => {
  expect(reviewTable([complete])).toMatchObject({ ok: true, current: 1, passedDoctor: 1 });
  expect(reviewTable([row]).ok).toBe(true);
  expect(reviewTable([row], undefined, { requireDoctor: true }).ok).toBe(false);
  expect(reviewTable([complete, { ...row, project: "legacy" }]).ok).toBe(false);
  const old = { ...complete.summary, version: 1 };
  expect(reviewTable([{ ...row, summary: old }]).ok).toBe(false);
  expect(JSON.stringify(complete.summary)).not.toContain("private");
});

it("keeps local problems separate, rejects malformed or contradictory results and exports only counts", () => {
  const issues = [{ code: "missing_package", spec: "private-package" }];
  const summary = summarizeProject(current, { ...healthy, status: "issues_found", issues });
  expect(summary).toMatchObject({
    version: 2,
    outcome: "current",
    doctor: { status: "issues_found", issues: 1, warnings: 0 },
  });
  const result = reviewTable([{ ...row, summary }]);
  expect(result).toMatchObject({ ok: false, current: 1, assessed: 1, passedDoctor: 0 });
  expect(result.markdown).toContain("1 issue");
  expect(result.markdown).toContain("Run regpick doctor");
  expect(JSON.stringify([result, summary])).not.toContain("private");
  for (const bad of [
    null,
    {},
    undefined,
    { ...healthy, command: "status" },
    { ...healthy, schemaVersion: 2 },
    { ...healthy, issues },
    { ...healthy, status: "issues_found" },
    { ...healthy, components: [] },
    { ...healthy, status: "error", error: { message: "private" } },
    {
      ...healthy,
      components: [{ ...healthy.components[0], files: [{ path: "a", status: "missing" }] }],
    },
  ]) {
    const checked = summarizeProject(current, bad);
    expect(reviewTable([{ ...row, summary: checked }]).ok).toBe(false);
    expect(JSON.stringify(checked)).not.toContain("private");
  }
  for (const doctor of [
    undefined,
    { status: "ok", issues: 1, warnings: 0 },
    { status: "issues_found", issues: 0, warnings: 0 },
    { status: "ok", issues: 0, warnings: -1 },
  ])
    expect(reviewTable([{ ...row, summary: { ...summary, doctor } }]).ok).toBe(false);
});

it("reports unverified package warnings without converting them into doctor failures", () => {
  const warnings = [{ package: "private-package", requirements: [], reason: "unverified" }];
  const summary = summarizeProject(current, { ...healthy, warnings });
  const result = reviewTable([{ ...row, summary }]);
  expect(result.ok).toBe(true);
  expect(result.markdown).toContain("1 warning");
  expect(result.markdown).not.toContain("private-package");
});

it("keeps checked counts separate from proposed changes and drops any source labels", () => {
  const scope = { components: 4, registries: 2, source: "private-name" };
  const summary = summarizeProject({ ...current, scope }, healthy);
  expect(summary.components).toBe(0);
  expect(summary.scope).toEqual({ components: 4, registries: 2 });
  expect(JSON.stringify(summary)).not.toContain("private");
  const report = reviewTable([{ ...row, summary }]);
  expect(report.ok).toBe(true);
  expect(report.markdown).toContain("4 components, 2 registries");
  for (const invalid of [
    { components: 0, registries: 0 },
    { components: 1, registries: 2 },
  ]) {
    expect(summarizeUpdate({ ...current, scope: invalid }).outcome).toBe("not_checked");
    expect(reviewTable([{ ...row, summary: { ...summary, scope: invalid } }]).ok).toBe(false);
  }
});
