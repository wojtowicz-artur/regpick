import { expect, it } from "vitest";
import {
  reviewReadiness,
  reviewTable,
  summarizeReadiness,
  summarizeCandidate,
  pluginId,
} from "@/review.js";

const digest = "a".repeat(64);
const source = "private-registry.json";
const name = "private-button";
const path = "src/private-button.ts";
const doctor = {
  schemaVersion: 1,
  command: "doctor",
  status: "ok",
  issues: [],
  warnings: [],
  mergeBases: {
    total: 1,
    verified: 1,
    portable: 1,
    committed: 1,
    skipped: 0,
    ready: true,
    commit: "c".repeat(40),
    lockfile: "matches",
  },
  components: [
    {
      name,
      source,
      version: null,
      files: [{ path, status: "modified" }],
      mergeBases: {
        storage: "portable",
        total: 1,
        verified: 1,
        unreadable: 0,
        files: [{ path, status: "verified", head: "matches" }],
      },
    },
  ],
};
const preview = (action = "replace", version = "1") => ({
  schemaVersion: 1,
  command: "update",
  status: "updates_available",
  candidateId: digest,
  externalDependencies: [],
  scope: { components: 1, registries: 1 },
  provenance: [
    {
      source,
      component: name,
      version: null,
      changed: true,
      adapter: "private-source",
      plugins: [{ name: "private-plugin", type: "source", version, apiVersion: 1 }],
    },
  ],
  typecheck: { status: "passed", checkedFiles: 1, diagnosticCount: 0, diagnostics: [] },
  components: [
    {
      name,
      source,
      currentVersion: null,
      availableVersion: null,
      files: {
        created: 0,
        modified: action === "conflict" ? 0 : 1,
        conflicts: action === "conflict" ? 1 : 0,
        details: [{ path, action, diff: "private-diff" }],
      },
    },
  ],
  skipped: [],
  packages: { dependencies: [], devDependencies: [] },
  warnings: [],
});
const project = (project: string, summary: unknown, profile?: string) => ({
  project,
  summary,
  profile,
  owner: "Team",
});
const summary = summarizeReadiness(preview(), doctor);
const web = project("web", summary);
const report = (value: unknown) => reviewReadiness([project("app", value)], digest);

it("distinguishes checked updates, clean merges and current consumers without exporting project details", () => {
  const current = summarizeReadiness(
    {
      ...preview(),
      status: "up_to_date",
      reason: "no_updates",
      components: [],
      provenance: preview().provenance.map((p) => ({ ...p, changed: false })),
      typecheck: { status: "no_changes" },
    },
    doctor,
  );
  const merged = summarizeReadiness(preview("merge"), doctor);
  const result = reviewReadiness(
    [web, project("docs", current), project("mobile", merged)],
    digest,
  );
  expect(result).toMatchObject({
    ok: true,
    total: 3,
    current: 1,
    ready: 2,
    blocked: 0,
    incomplete: 0,
  });
  expect(result.rows.map((r) => r.status)).toEqual(["ready", "current", "merge"]);
  expect(JSON.stringify([summary, current, result])).not.toMatch(/private-|cccccccccccc/);
  expect(reviewTable([web], digest).ok).toBe(false);
  expect(report(summarizeCandidate(preview(), doctor)).ok).toBe(false);
});

it("retains conflicts alongside incomplete checks and sanitizes compiler diagnostics", () => {
  const conflicts = summarizeReadiness(
    { ...preview("conflict"), typecheck: { status: "incomplete", reason: "private-problem" } },
    doctor,
  );
  const failed = summarizeReadiness(
    {
      ...preview(),
      typecheck: {
        status: "failed",
        checkedFiles: 1,
        diagnosticCount: 1,
        diagnostics: [{ code: 2322, file: path }],
      },
    },
    doctor,
  );
  const result = reviewReadiness([project("one", conflicts), project("two", failed)], digest);
  expect(result).toMatchObject({
    ok: false,
    blocked: 2,
    rows: [
      { status: "conflict", counts: { conflicts: 1 }, blockers: ["conflict", "types"] },
      { status: "ready", typecheck: "failed", blockers: ["types"] },
    ],
  });
  expect(JSON.stringify([conflicts, failed, result])).not.toMatch(/private-|2322/);
});

it("rejects absent and contradictory evidence including local-only bases", () => {
  const { provenance: _provenance, ...plain } = preview();
  const { mergeBases, ...local } = doctor;
  for (const invalid of [
    undefined,
    null,
    {},
    { ...summary, version: 3 },
    { ...summary, provenance: null },
    {
      ...summary,
      provenance: {
        version: 1,
        plugins: [...summary.provenance!.plugins, ...summary.provenance!.plugins],
      },
    },
    { ...summary, candidate: { ...summary.candidate, conflicts: 1 } },
    { ...summary, candidate: { ...summary.candidate, candidateId: "f".repeat(64) } },
    { ...summary, typecheck: "no_changes" },
    summarizeReadiness(plain, doctor),
    summarizeReadiness(preview(), local),
    summarizeReadiness(preview(), { ...doctor, mergeBases: { ...mergeBases, committed: 0 } }),
    summarizeReadiness(
      { ...preview(), typecheck: { ...preview().typecheck, checkedFiles: 2 } },
      doctor,
    ),
    summarizeReadiness(
      { ...preview(), typecheck: { ...preview().typecheck, diagnosticCount: 1 } },
      doctor,
    ),
  ])
    expect(report(invalid)).toMatchObject({ ok: false, incomplete: 1 });
  expect(
    report(
      summarizeReadiness(preview(), { ...doctor, mergeBases: { ...mergeBases, ready: false } }),
    ),
  ).toMatchObject({ ok: false, blocked: 1, rows: [{ blockers: ["bases"] }] });
  expect(reviewReadiness([], digest).ok).toBe(false);
  expect(() => reviewReadiness([web, web], digest)).toThrow(/unique/);
  expect(() => reviewReadiness([web], "invalid")).toThrow(/SHA-256/);
});

it("isolates plugin revisions by trusted profile and ignores evidence from another release", () => {
  const newer = summarizeReadiness(preview("replace", "2"), doctor);
  const changed = project("store", newer);
  const conflict = reviewReadiness([web, changed], digest);
  expect(conflict).toMatchObject({ ok: false, blocked: 2 });
  for (const entry of conflict.rows)
    expect(entry.differentPluginIds).toEqual([pluginId("private-plugin")]);
  expect(reviewReadiness([web, { ...changed, profile: "next" }], digest).ok).toBe(true);
  const wrong = { ...newer, candidate: { ...newer.candidate, candidateId: "b".repeat(64) } };
  expect(reviewReadiness([web, project("other", wrong)], digest)).toMatchObject({
    ready: 1,
    incomplete: 1,
  });
});

it("respects revision approvals, untrusted extra fields and markdown boundaries", () => {
  const dirty = project("app|x\n<script>", {
    ...summary,
    secret: "private-extra",
    profile: "private-profile",
  });
  const result = reviewReadiness([dirty], digest, {
    approval: { candidateId: digest, projects: [] },
  });
  expect(result.rows[0].blockers).toContain("approval");
  expect(result.markdown).not.toMatch(/app\|x|<script>/);
  expect(JSON.stringify(result)).not.toContain("private-");
});

it("reports local health problems, unavailable checks and external drift independently", () => {
  const broken = summarizeReadiness(preview(), {
    ...doctor,
    status: "issues_found",
    issues: [{ code: "missing_package", spec: "private-package" }],
  });
  expect(report(broken)).toMatchObject({ blocked: 1, rows: [{ blockers: ["doctor"] }] });
  const withoutCompiler = summarizeReadiness(
    { ...preview(), typecheck: { status: "incomplete", reason: "private-reason" } },
    doctor,
  );
  expect(report(withoutCompiler)).toMatchObject({ incomplete: 1, rows: [{ blockers: ["types"] }] });
  const consumer = (projectName: string, revision: string) =>
    project(projectName, {
      ...summary,
      candidate: {
        ...summary.candidate,
        scope: { components: 2, registries: 2 },
        externalDependencies: [{ id: "b".repeat(64), revision: revision.repeat(64) }],
      },
    });
  const drift = reviewReadiness([consumer("one", "1"), consumer("two", "2"), web], digest);
  expect(drift).toMatchObject({
    blocked: 2,
    ready: 1,
    rows: [{ blockers: ["external"] }, { blockers: ["external"] }, { blockers: [] }],
  });
  expect(JSON.stringify([broken, withoutCompiler, drift])).not.toContain("private-");
});
