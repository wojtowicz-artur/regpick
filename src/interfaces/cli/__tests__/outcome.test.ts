import { expect, it } from "vitest";
import type { PreviewResult } from "@/domain/models/results.js";
import { commandOutcome } from "../outcome.js";

const preview: PreviewResult = {
  command: "update",
  status: "updates_available",
  components: [],
  packages: { dependencies: [], devDependencies: [] },
  warnings: [],
  skipped: [],
};
const intent = { command: "update", flags: { cwd: ".", check: true } } as const;

it("prioritizes typecheck failures over the pending update signal", () => {
  expect(
    commandOutcome(intent, {
      ...preview,
      typecheck: { status: "failed", checkedFiles: 1, diagnosticCount: 1, diagnostics: [] },
    }),
  ).toEqual({ code: 1, reason: "typecheck_failed" });
  expect(
    commandOutcome(intent, {
      ...preview,
      typecheck: { status: "incomplete", reason: "Missing input" },
    }),
  ).toEqual({ code: 1, reason: "typecheck_incomplete", detail: "Missing input" });
  expect(commandOutcome(intent, preview)).toMatchObject({ code: 1, reason: "updates_available" });
  expect(commandOutcome({ command: "update", flags: { cwd: ".", dryRun: true } }, preview)).toEqual(
    { code: 0 },
  );
});

it.each([true, false])(
  "returns a review signal only for an unsuccessful checked roster (check=%s)",
  (check) => {
    const review = {
      command: "review",
      roster: "projects.json",
      flags: { cwd: ".", candidate: "candidate.json", check, format: "json" },
    } as const;
    expect(commandOutcome(review, { command: "review", ok: true })).toEqual({ code: 0 });
    expect(commandOutcome(review, { command: "review", ok: false })).toEqual({
      code: check ? 2 : 0,
    });
  },
);
