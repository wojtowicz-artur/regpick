import { it, expect } from "vitest";
import { externalId } from "@/domain/external.js";
import {
  comparePluginVersions,
  evaluateRelease,
  summarizeProvenance,
  renderMarkdown,
  reviewTable,
  summarizeCandidate,
  summarizeProject,
  summarizeUpdate,
} from "@/review.js";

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
  expect(reviewTable([row])).toMatchObject({ ok: false, current: 0, assessed: 0 });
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
  expect(unknown).toMatchObject({ total: 3, assessed: 0, ok: false });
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
  expect(reviewTable([first], digest).ok).toBe(false);
  expect(reviewTable([row], digest).ok).toBe(false);
  expect(reviewTable([first, second])).toMatchObject({ ok: false, assessed: 0 });
  expect(reviewTable([first, second], digest)).toMatchObject({ ok: false, assessed: 0 });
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

it("keeps v1 informative but requires doctor evidence for release decisions", () => {
  expect(reviewTable([complete])).toMatchObject({ ok: true, current: 1, passedDoctor: 1 });
  expect(row.summary.outcome).toBe("current");
  const oldReport = evaluateRelease([row], undefined, { requireDoctor: false });
  expect(oldReport).toMatchObject({
    ok: false,
    requireDoctor: true,
    assessed: 0,
    rows: [{ legacy: true, status: "not_checked" }],
  });
  expect(renderMarkdown(oldReport)).toContain("Export a v2 project summary");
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

const revision = "3".repeat(64);
const external = (name = "@private/icon", rev: string | null = revision, candidate = digest) => ({
  id: externalId(candidate, name),
  name,
  ...(rev === null
    ? { status: "retained" }
    : { status: "resolved", version: "private version", revision: rev }),
});
function candidateResult(entries = [external()], candidateId = digest) {
  const resolved = entries.filter((d) => d.status === "resolved");
  return {
    ...current,
    candidateId,
    externalDependencies: entries,
    scope: {
      components: resolved.length + 1,
      registries: new Set(resolved.map((d) => d.name.split("/")[0])).size + 1,
    },
  };
}
const candidateRow = (project: string, input: unknown = candidateResult()) => ({
  project,
  owner: "UI",
  summary: summarizeCandidate(input, healthy),
});

it("compares the revisions of shared dependencies even when both projects are current", () => {
  const first = candidateRow("store");
  const second = candidateRow("dashboard");
  expect(first.summary).toMatchObject({
    version: 3,
    candidateId: digest,
    outcome: "current",
    externalDependencies: [{ id: external().id, revision }],
  });
  expect(reviewTable([first, second], digest)).toMatchObject({
    ok: true,
    current: 2,
    passedDoctor: 2,
    external: { shared: 1, different: 0, retained: 0 },
  });
  const third = candidateRow("portal", candidateResult([external(undefined, "4".repeat(64))]));
  const report = reviewTable([first, second, third], digest);
  expect(report).toMatchObject({
    ok: false,
    assessed: 3,
    current: 3,
    passedDoctor: 3,
    external: { shared: 1, different: 1, retained: 0 },
  });
  expect(report.differentExternalIds).toEqual([external().id]);
  expect(report.markdown).toContain("3 awaiting review");
  expect(report.markdown).toContain("Compare external revisions");
  expect(report.markdown).toContain(external().id.slice(0, 12));
  expect(report.markdown).toContain("4".repeat(12));
  expect(JSON.stringify([first, third, report])).not.toMatch(/private|icon/);
  const legacy = summarizeProject(candidateResult(), healthy);
  expect(legacy.version).toBe(2);
  expect(legacy).not.toHaveProperty("externalDependencies");
  expect(summarizeUpdate(candidateResult()).version).toBe(1);
});

it("checks overlaps rather than requiring identical selections or comparing different candidates", () => {
  const store = candidateRow("store", candidateResult([external(), external("@other/home")]));
  const docs = candidateRow("docs", candidateResult([external("@private/clock"), external()]));
  const extra = candidateRow("extra", candidateResult([external("@other/icon", "9".repeat(64))]));
  expect(reviewTable([store, docs, extra])).toMatchObject({
    ok: true,
    external: { shared: 1, different: 0, retained: 0 },
  });
  const other = "b".repeat(64);
  const wrong = candidateRow(
    "wrong",
    candidateResult([external(undefined, "f".repeat(64), other)], other),
  );
  expect(reviewTable([store, wrong], digest)).toMatchObject({
    ok: false,
    assessed: 1,
    external: { shared: 0, different: 0, retained: 0 },
  });
  expect(reviewTable([store, wrong])).toMatchObject({ ok: false, assessed: 0 });
  expect(reviewTable([store, wrong], digest).markdown).not.toContain("f".repeat(12));
  const self = candidateRow("native", candidateResult([]));
  expect(reviewTable([self], digest)).toMatchObject({
    ok: true,
    external: { shared: 0, different: 0, retained: 0 },
  });
});

it("marks a reached exclusion as unverified, independently of local health", () => {
  const retained = candidateRow("kept", candidateResult([external(undefined, null)]));
  const latest = candidateRow("current");
  const table = reviewTable([retained, latest]);
  expect(table).toMatchObject({
    ok: false,
    current: 2,
    passedDoctor: 2,
    external: { shared: 0, different: 0, retained: 1 },
  });
  expect(table.markdown).toContain("Check retained items");
  expect(table.markdown).toContain("1 awaiting review");
  expect(retained.summary.externalDependencies).toEqual([{ id: external().id, revision: null }]);
});

it("rejects incomplete or inconsistent candidate exports and mixtures with older artifacts", () => {
  const version2 = { ...row, summary: summarizeProject(candidateResult(), healthy) };
  for (const target of [undefined, digest]) {
    const policy = { requireDoctor: false, requireExternalRevisions: false };
    const report = evaluateRelease([version2], target, policy);
    expect(report).toMatchObject({
      ok: false,
      assessed: 0,
      current: 0,
      rows: [{ legacy: true, status: "not_checked" }],
    });
    expect(reviewTable([version2], target, policy).markdown).toContain(
      "Export a v3 candidate summary",
    );
    expect(reviewTable([candidateRow("next", candidateResult([]))], target, policy).ok).toBe(true);
  }
  const old = reviewTable([version2], digest, { requireExternalRevisions: true });
  expect(old.ok).toBe(false);
  expect(old.markdown).toContain("Export a v3 candidate summary");
  expect(reviewTable([version2, candidateRow("next")], digest)).toMatchObject({
    ok: false,
    assessed: 1,
  });
  const valid = candidateResult();
  for (const raw of [
    current,
    { ...current, candidateId: digest },
    { ...valid, scope: undefined },
    { ...valid, planId: digest },
    { ...valid, candidateId: undefined },
    { ...valid, scope: { components: 1, registries: 1 } },
    { ...valid, externalDependencies: [] },
    candidateResult([external(), external()]),
    candidateResult([{ ...external(), id: "a".repeat(64) }]),
    candidateResult([external("not-qualified")]),
    candidateResult([external(undefined, "private-token")]),
    candidateResult([{ ...external(), status: "retained" }]),
    { ...valid, externalDependencies: [{ ...external(), revision: null }] },
    {
      ...valid,
      externalDependencies: [{ id: external().id, status: "resolved", version: null, revision }],
    },
  ]) {
    const summary = summarizeCandidate(raw, healthy);
    expect(summary.outcome).toBe("not_checked");
    expect(JSON.stringify(summary)).not.toContain("private");
    expect(reviewTable([{ ...row, summary }], digest).ok).toBe(false);
  }
  const ok = candidateRow("current").summary;
  for (const entry of [
    { ...ok, version: 2 },
    { ...ok, externalDependencies: undefined },
    { ...ok, scope: undefined },
    { ...ok, candidateId: null },
    { ...ok, externalDependencies: [] },
    { ...ok, externalDependencies: [...ok.externalDependencies, ...ok.externalDependencies] },
    { ...ok, externalDependencies: [{ id: "bad", revision }] },
    { ...ok, externalDependencies: [{ id: external().id, revision: "private-token" }] },
    { ...ok, doctor: { status: "ok", issues: 1, warnings: 0 } },
  ]) {
    const result = reviewTable([{ ...row, summary: entry }], digest, {
      requireExternalRevisions: true,
    });
    expect(result.ok).toBe(false);
    expect(result.markdown).not.toContain("private");
  }
});

it("keeps all extra fields on incoming revision records out of the export", () => {
  const noisy = {
    ...external(),
    endpoint: "https://private.example",
    file: "private.ts",
    text: "private source",
  };
  const a = external("@team/globe");
  const one = candidateRow("web", candidateResult([noisy, a])).summary;
  const two = candidateRow("docs", candidateResult([a, external()])).summary;
  expect(one).toEqual(two);
  expect(JSON.stringify(one)).not.toMatch(/private|icon|globe|team|http/);
  for (const entry of one.externalDependencies)
    expect(Object.keys(entry).sort()).toEqual(["id", "revision"]);
});

it("returns every divergent full identifier while keeping the Markdown table short", () => {
  const keys = Array.from({ length: 6 }, (_, i) => "@private/item-" + i);
  const a = keys.map((name) => external(name));
  const b = keys.map((name) => external(name, "3".repeat(63) + "4"));
  const report = reviewTable([
    candidateRow("A", candidateResult(a)),
    candidateRow("B", candidateResult(b)),
  ]);
  expect(report.ok).toBe(false);
  expect(report.external).toEqual({ shared: 6, different: 6, retained: 0 });
  expect(report.differentExternalIds).toEqual(a.map((d) => d.id).sort());
  expect(report.markdown).toContain("+3 more");
  expect(report.markdown).toContain("3".repeat(64));
  expect(report.markdown).toContain("3".repeat(63) + "4");
  expect(report.markdown).not.toContain("private");
});

it("checks one current consumer against independently approved revisions for this candidate", () => {
  const project = { ...candidateRow("store"), profile: "main/stable" };
  const entry = { id: external().id, revision };
  const policy = {
    approval: {
      candidateId: digest,
      projects: [{ project: "store", profile: "main/stable", entries: [entry] }],
    },
  };
  const approved = evaluateRelease([project], digest, policy);
  expect(approved).toMatchObject({ ok: true, rows: [{ ok: true, approval: [] }] });
  expect(renderMarkdown(JSON.parse(JSON.stringify(approved)))).toEqual(
    reviewTable([project], digest, policy).markdown,
  );
  const updated = {
    ...candidateRow("store", candidateResult([external(undefined, "5".repeat(64))])),
    profile: "main/stable",
  };
  const changed = evaluateRelease([updated], digest, policy);
  expect(changed).toMatchObject({
    ok: false,
    current: 1,
    passedDoctor: 1,
    rows: [{ approval: [{ code: "changed", id: entry.id }] }],
  });
  expect(renderMarkdown(changed)).toContain("changed");
  expect(
    evaluateRelease([{ ...project, profile: "main/canary" }], digest, policy).rows[0].approval,
  ).toEqual([{ code: "wrong_profile" }]);
  expect(evaluateRelease([{ ...project, summary: undefined }], digest, policy).ok).toBe(false);
  expect(
    evaluateRelease([project], digest, { approval: { candidateId: digest, projects: [] } }).ok,
  ).toBe(false);
  expect(() => evaluateRelease([project], "b".repeat(64), policy)).toThrow(/candidate/);
  expect(() => evaluateRelease([], digest, policy)).toThrow(/roster/);
});

it("checks the exact expected subset, rejects duplicate or malformed approvals and ignores private extra fields", () => {
  const missing = { id: "1".repeat(64), revision };
  const app = candidateRow("store");
  const kept = candidateRow("store", candidateResult([external(undefined, null)]));
  const check = (entries: { id: string; revision: string }[], row = app) =>
    evaluateRelease([row], digest, {
      approval: { candidateId: digest, projects: [{ project: "store", entries }] },
    });
  const result = check([missing]);
  expect(result.rows[0].approval).toEqual(
    expect.arrayContaining([
      { code: "missing", id: missing.id },
      { code: "unexpected", id: external().id },
    ]),
  );
  expect(check([{ id: external().id, revision }], kept).rows[0].approval).toEqual([
    { code: "retained", id: external().id },
  ]);
  expect(() => check([missing, missing])).toThrow(/Duplicate/);
  expect(() => check([{ ...missing, revision: "bad" }])).toThrow(/Invalid/);
  const noisy = {
    ...app.summary,
    secret: "private",
    doctor: { ...app.summary.doctor, secret: "private" },
    externalDependencies: app.summary.externalDependencies.map((entry) => ({
      ...entry,
      secret: "private",
    })),
  };
  expect(JSON.stringify(check([], { ...app, summary: noisy }))).not.toContain("private");
});

it("compares only within trusted roster profiles, ignoring group names from summaries", () => {
  const a = { ...candidateRow("store"), profile: "a" };
  const b = {
    ...candidateRow("docs", candidateResult([external(undefined, "7".repeat(64))])),
    profile: "b",
  };
  expect(evaluateRelease([a, b], digest)).toMatchObject({
    ok: true,
    external: { shared: 0, different: 0 },
  });
  const report = evaluateRelease(
    [a, { ...b, profile: "a", summary: { ...b.summary, profile: "b" } }],
    digest,
  );
  expect(report).toMatchObject({ ok: false, external: { shared: 1, different: 1 } });
  expect(renderMarkdown(report)).toContain("Compare external revisions");
});

it("checks registry coverage against provenance, including shadcn namespaces", () => {
  const report = (source: string, names: string[], registries: number) => ({
    ...current,
    scope: { components: names.length, registries },
    provenance: names.map((component) => ({
      component,
      source,
      adapter: "file",
      version: null,
      changed: false,
      plugins: [],
    })),
  });
  const test = (source: string, names: string[], registries: number) =>
    comparePluginVersions([summarizeProvenance(report(source, names, registries))]);
  expect(test("registry.json", ["button", "card"], 2)).toMatchObject({
    ok: false,
    incomplete: [0],
  });
  expect(test("registry.json", ["button", "card"], 1).ok).toBe(true);
  expect(test("components://shadcn", ["@a/button", "@b/card"], 2).ok).toBe(true);
  expect(test("components://shadcn", ["@a/button", "@b/card"], 1).ok).toBe(false);
});

it("compares shared plugin revisions across subsets and skips entire invalid reports", () => {
  const other = "b".repeat(64);
  const a = { id: digest, revision: digest };
  const b = { id: other, revision: other };
  const report = (...plugins: (typeof a)[]) => ({ version: 1, plugins });
  expect(comparePluginVersions([report(a), report(b), report()]).ok).toBe(true);
  expect(
    comparePluginVersions([
      report(a, b),
      report({ ...b, revision: digest }, a, a),
      report({ ...a, revision: other }),
      report(a),
    ]),
  ).toEqual({ ok: false, incomplete: [1], differentPluginIds: [digest] });
});
