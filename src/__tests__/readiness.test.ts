import { externalId } from "@/domain/external.js";
import { expect, it } from "vitest";
import {
  reviewReadiness,
  evaluateReadiness,
  renderReadinessMarkdown,
  reviewTable,
  summarizeReadiness,
  summarizeCandidate,
  summarizeUpdate,
  summarizeProject,
  pluginId,
  reviewProvenance,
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

it("keeps the v4 decision independent of formatting and preserves the 0.49 wrapper", () => {
  const options = { approval: { candidateId: digest, projects: [] } };
  const evaluation = evaluateReadiness([web], digest, options);
  expect(evaluation).not.toHaveProperty("markdown");
  expect(evaluation.rows[0].blockers).toEqual(["approval"]);
  const markdown = renderReadinessMarkdown(evaluation);
  expect(reviewReadiness([web], digest, options)).toEqual({ ...evaluation, markdown });
  expect(renderReadinessMarkdown(JSON.parse(JSON.stringify(evaluation)))).toBe(markdown);
  expect(renderReadinessMarkdown(evaluation, { maxRows: 1 })).toBe(markdown);
  expect(evaluateReadiness([], digest)).toMatchObject({ ok: false, total: 0 });
});

it("limits only the rendered rows, prioritizing missing results and blockers in roster order", () => {
  const roster = [
    web,
    project("absent", undefined),
    project("mobile", { ...summary, bases: "not_ready" }),
    project("last", summary),
  ];
  const evaluation = evaluateReadiness(roster, digest);
  const original = JSON.stringify(evaluation);
  const markdown = renderReadinessMarkdown(evaluation, { maxRows: 2 });
  expect(markdown).toContain("Showing 2 of 4");
  expect(markdown).toContain("2 ready for review");
  expect(markdown).toContain("1 blocked · 1 incomplete");
  expect(markdown).not.toMatch(/`web`|`last`/);
  expect(markdown).toMatch(/absent[\s\S]*mobile/);
  expect(renderReadinessMarkdown(evaluation, { maxRows: 3 })).toMatch(/mobile[\s\S]*`web`/);
  expect(JSON.stringify(evaluation)).toBe(original);
  expect(evaluation.ok).toBe(false);
  for (const maxRows of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(() => renderReadinessMarkdown(evaluation, { maxRows })).toThrow(/maxRows/);
});

it("rejects malformed or contradictory nested evidence before indexing shared revisions", () => {
  for (const candidate of [
    { ...summary.candidate, version: 2 },
    { ...summary.candidate, doctor: { status: "ok", issues: 1, warnings: 0 } },
    { ...summary.candidate, merges: 2, outcome: "merge" },
    { ...summary.candidate, scope: { components: 0, registries: 1 } },
    { ...summary.candidate, externalDependencies: [{ id: digest, revision: digest }] },
  ]) {
    const other = project("other", {
      ...summary,
      candidate,
      provenance: { version: 1, plugins: [{ id: pluginId("private-plugin"), revision: digest }] },
    });
    expect(evaluateReadiness([web, other], digest)).toMatchObject({
      ready: 1,
      incomplete: 1,
      blocked: 0,
    });
  }
});

it("reports shared plugin drift across the entire roster even when only one row is displayed", () => {
  const roster = Array.from({ length: 1000 }, (_, i) => project(String(i), summary));
  roster.push(project("last", summarizeReadiness(preview("replace", "2"), doctor)));
  const report = evaluateReadiness(roster, digest);
  expect(report).toMatchObject({ ok: false, total: 1001, blocked: 1001 });
  expect(renderReadinessMarkdown(report, { maxRows: 1 })).toContain("Align shared plugin versions");
  expect(report.rows[1000].blockers).toEqual(["drift"]);
});

it("exports v4 evidence and collects trusted files with bounded output and full JSON", async () => {
  const { execa } = await import("execa");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const cwd = await mkdtemp(join(tmpdir(), "review-ci-"));
  const run = (...args: string[]) =>
    execa(
      process.execPath,
      [resolve("examples/ci/review.mjs"), "--readiness", "--candidate-id", digest, ...args],
      { cwd, input: JSON.stringify(preview()), reject: false },
    );
  try {
    await writeFile(join(cwd, "doctor.json"), JSON.stringify(doctor));
    const local = await run("--export", "--doctor", "doctor.json");
    expect(local.exitCode).toBe(0);
    expect(JSON.parse(local.stdout)).toEqual(summary);
    const projects = Array.from({ length: 34 }, (_, i) => ({
      project: "app" + i,
      owner: "Team",
      profile: "web",
      artifact: i + ".json",
    }));
    await writeFile(join(cwd, "roster.json"), JSON.stringify(projects));
    for (const row of projects.slice(0, 32)) await writeFile(join(cwd, row.artifact), local.stdout);
    await writeFile(join(cwd, "33.json"), "{bad-json");
    const collect = (...args: string[]) => run("--collect", "roster.json", ...args);
    const result = await collect("--json");
    expect(result.exitCode).toBe(1);
    const full = JSON.parse(result.stdout);
    expect(full).toMatchObject({ total: 34, ready: 32, incomplete: 2 });
    expect(full.rows[0].profile).toBe("web");
    expect(full).not.toHaveProperty("markdown");
    const limited = await collect("--max-rows", "1");
    expect(limited.exitCode).toBe(1);
    expect(limited.stdout).toContain("`app32`");
    expect(limited.stdout).not.toContain("`app0`");
    for (const row of projects.slice(32)) await writeFile(join(cwd, row.artifact), local.stdout);
    expect((await collect("--json")).exitCode).toBe(0);
    projects[1].artifact = projects[0].artifact;
    await writeFile(join(cwd, "roster.json"), JSON.stringify(projects));
    expect((await collect("--json")).stderr).toContain("distinct artifact");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}, 30000);

it.each(["created", "modified", "conflicts"] as const)(
  "rejects a preview whose %s count contradicts the file actions",
  (field) => {
    const plan = preview();
    plan.components[0].files[field]++;
    const evidence = summarizeReadiness(plan, doctor);
    expect(evidence.candidate.outcome).toBe("not_checked");
    expect(evidence.provenance).toBeNull();
    expect(report(evidence)).toMatchObject({ ok: false, incomplete: 1 });
    expect(summarizeUpdate(plan).outcome).toBe("not_checked");
    expect(summarizeProject(plan, doctor).outcome).toBe("not_checked");
    expect(summarizeCandidate(plan, doctor).outcome).toBe("not_checked");
  },
);

it("requires a supported doctor response before reporting verified originals", () => {
  for (const schemaVersion of [undefined, 2]) {
    const result = summarizeReadiness(preview(), { ...doctor, schemaVersion });
    expect(result.bases).toBe("not_checked");
    expect(result.candidate.doctor.status).toBe("not_checked");
    expect(report(result).ok).toBe(false);
  }
});

it("never reuses a previous decision after input edits", () => {
  const plan = preview();
  const original = structuredClone(plan);
  expect(report(summarizeReadiness(plan, doctor)).ok).toBe(true);
  expect(plan).toEqual(original);
  plan.components[0].files.details[0].action = "conflict";
  plan.components[0].files.modified = 0;
  plan.components[0].files.conflicts = 1;
  expect(report(summarizeReadiness(plan, doctor))).toMatchObject({ ok: false, blocked: 1 });
  expect(summarizeReadiness(plan, doctor).candidate.conflicts).toBe(1);
});

it("does not accept duplicate TypeScript write paths as coverage for distinct files", () => {
  const plan = preview();
  const files = plan.components[0].files;
  files.details.push({ ...files.details[0] });
  files.modified++;
  plan.typecheck.checkedFiles++;
  const evidence = summarizeReadiness(plan, doctor);
  expect(report(evidence)).toMatchObject({ ok: false, incomplete: 1 });
});

it("does not strip contradictory metadata from retained dependencies before validation", () => {
  const plan = preview();
  const retained = {
    name: "@ui/label",
    id: externalId(digest, "@ui/label"),
    status: "retained",
    revision: digest,
  };
  const evidence = summarizeReadiness({ ...plan, externalDependencies: [retained] }, doctor);
  expect(evidence.candidate.outcome).toBe("not_checked");
});

it("keeps extra properties private even when reading local plugin details", () => {
  const plan = preview();
  Object.assign(plan.provenance[0], { secret: "private-extra" });
  Object.assign(plan.provenance[0].plugins[0], { url: "private-extra" });
  const result = reviewProvenance(plan);
  expect(result).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain("private-extra");
  expect(JSON.stringify(summarizeReadiness(plan, doctor))).not.toContain("private-extra");
});

it("never hides missing originals behind an apparent replacement", () => {
  const plan = preview();
  Object.assign(plan.components[0].files.details[0], { mergeIssue: "missing_base" });
  expect(report(summarizeReadiness(plan, doctor)).ok).toBe(false);
});

it("counts writes and unresolved files independently of the compiler outcome in v4", () => {
  const plan = preview();
  const files = plan.components[0].files;
  const details = ["create", "replace", "merge", "sync", "preserve", "untrack", "conflict"].map(
    (action) => ({
      path: action + ".ts",
      action,
      ...(action === "conflict" && { mergeIssue: "missing_base" }),
    }),
  );
  Object.assign(files, { created: 1, modified: 2, conflicts: 1, details });
  const update = { ...plan, typecheck: { status: "incomplete", reason: "private-diagnostic" } };
  expect(summarizeCandidate(update, doctor).outcome).toBe("not_checked");
  const evidence = summarizeReadiness(update, doctor);
  expect(evidence.candidate).toMatchObject({
    outcome: "missing_base",
    writes: 3,
    merges: 1,
    conflicts: 1,
    missingBases: 1,
    detached: 1,
  });
  expect(report(evidence)).toMatchObject({
    blocked: 1,
    rows: [{ blockers: ["missing_base", "types"] }],
  });
  expect(JSON.stringify(evidence)).not.toContain("private-");
});
