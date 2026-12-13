// Synthetic boundary checks only. These timings are not field results.
import assert from "node:assert/strict";
import { summarize, template } from "./measure.mjs";

const pilot = template();
assert.equal(summarize(pilot).outcome, "incomplete");
const blank = summarize(pilot);
for (const name of [
  "reductionPercent",
  "unexpectedWrites",
  "blocked",
  "missedOperations",
  "returned",
]) {
  assert.equal(blank[name], null, name);
}
assert.equal(blank.writeChecks, 0);
assert.equal(blank.operationChecks, 0);
assert.equal(blank.followUps, 0);
const early = template();
early.teams[0].changes[0].unexpectedWrites = 1;
assert.equal(summarize(early).outcome, "stop");
assert.equal(summarize(early).unexpectedWrites, 1);
early.teams[0].changes[0].unexpectedWrites = 0;
early.teams[0].changes[0].missedOperations = 2;
assert.equal(summarize(early).outcome, "review");
assert.equal(summarize(early).unexpectedWrites, null);
assert.equal(summarize(early).missedOperations, 2);
for (const [index, team] of pilot.teams.entries()) {
  team.setupSeconds = 120 + index;
  team.returned = index !== 2;
  for (const change of team.changes)
    Object.assign(change, {
      completed: true,
      shadcnSeconds: 100,
      regpickSeconds: 70,
      unexpectedWrites: 0,
      missedOperations: 0,
      suggestion: "none",
    });
}
const sample = pilot.teams[0].changes[0];
sample.suggestion = "edited";
sample.regpickSeconds = 1800;
const result = summarize(pilot);
assert.equal(result.outcome, "target_met");
assert.equal(result.pairedTimes, 30);
assert.equal(result.operationChecks, 30);
assert.equal(result.writeChecks, 30);
assert.equal(result.unexpectedWrites, 0);
assert.equal(result.missedOperations, 0);
assert.equal(result.blocked, 0);
assert.equal(result.returned, 2);
assert.equal(result.medianSetupSeconds, 121);
assert.equal(result.reductionPercent, 30);
assert.equal(result.suggestions.edited, 1);
pilot.teams[0].returned = false;
assert.equal(summarize(pilot).outcome, "target_missed");
pilot.teams[0].returned = null;
assert.equal(summarize(pilot).outcome, "incomplete");
pilot.teams[0].returned = true;
for (const team of pilot.teams) for (const change of team.changes) change.regpickSeconds = 71;
assert.equal(summarize(pilot).outcome, "target_missed");
sample.shadcnSeconds = null;
assert.equal(summarize(pilot).outcome, "incomplete");
assert.equal(summarize(pilot).reductionPercent, null);
sample.completed = false;
assert.equal(summarize(pilot).outcome, "review");
sample.unexpectedWrites = 1;
assert.equal(summarize(pilot).outcome, "stop");
sample.unexpectedWrites = -1;
assert.throws(() => summarize(pilot), /unexpectedWrites/);
assert.throws(() => summarize({ ...pilot, teams: [] }), /teams/);
const uneven = template();
uneven.teams[0].changes[0].first = "regpick";
assert.throws(() => summarize(uneven), /first/);
console.log("Pilot calculator verified with synthetic test cases.");
