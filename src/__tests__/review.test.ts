import { it, expect } from "vitest";
import { reviewTable, summarizeUpdate } from "@/review.js";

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
