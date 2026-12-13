// Offline comparison for three teams, with ten paired changes per team.
// Unknowns stay null. Never infer a pass from missing timing or safety data.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function template() {
  return {
    version: 1,
    teams: Array.from({ length: 3 }, (_, team) => ({
      setupSeconds: null,
      returned: null,
      changes: Array.from({ length: 10 }, (_, i) => ({
        first: (i + team) % 2 ? "regpick" : "shadcn",
        completed: null,
        shadcnSeconds: null,
        regpickSeconds: null,
        unexpectedWrites: null,
        missedOperations: null,
        suggestion: null,
      })),
    })),
  };
}

function check(condition, label) {
  if (!condition) throw new Error("Invalid pilot field " + label + ".");
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize(pilot) {
  check(pilot?.version === 1 && Array.isArray(pilot.teams) && pilot.teams.length === 3, "teams");
  const seconds = (n) => Number.isSafeInteger(n) && n > 0;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  const decision = (value) => typeof value === "boolean";
  const suggestions = { none: 0, accepted: 0, edited: 0, rejected: 0 };
  const baseline = [],
    regpick = [],
    setup = [];
  let reported = 0,
    blocked = 0,
    completionChecks = 0,
    writeChecks = 0,
    operationChecks = 0,
    returned = 0,
    followUps = 0,
    unexpectedWrites = 0,
    missedOperations = 0;
  for (const [t, team] of pilot.teams.entries()) {
    const id = "teams[" + t + "]";
    check(Array.isArray(team?.changes) && team.changes.length === 10, id + ".changes");
    check(team.setupSeconds === null || count(team.setupSeconds), id + ".setupSeconds");
    check(team.returned === null || decision(team.returned), id + ".returned");
    if (team.setupSeconds !== null) setup.push(team.setupSeconds);
    if (team.returned !== null) followUps++;
    if (team.returned) returned++;
    let first = 0;
    for (const [i, row] of team.changes.entries()) {
      const field = id + ".changes[" + i + "]";
      check(["shadcn", "regpick"].includes(row?.first), field + ".first");
      if (row.first === "regpick") first++;
      for (const [key, valid] of Object.entries({
        completed: decision,
        shadcnSeconds: seconds,
        regpickSeconds: seconds,
        unexpectedWrites: count,
        missedOperations: count,
        suggestion: (v) => typeof v === "string" && Object.hasOwn(suggestions, v),
      }))
        check(row[key] === null || valid(row[key]), field + "." + key);
      if (row.completed !== null) completionChecks++;
      if (row.unexpectedWrites !== null) {
        writeChecks++;
        unexpectedWrites += row.unexpectedWrites;
      }
      if (row.missedOperations !== null) {
        operationChecks++;
        missedOperations += row.missedOperations;
      }
      if (row.suggestion !== null) suggestions[row.suggestion]++;
      if (row.completed === false) blocked++;
      if (
        row.completed === null ||
        row.unexpectedWrites === null ||
        row.missedOperations === null ||
        row.suggestion === null
      )
        continue;
      if (row.completed) {
        if (row.shadcnSeconds === null || row.regpickSeconds === null) continue;
        baseline.push(row.shadcnSeconds);
        regpick.push(row.regpickSeconds);
      }
      reported++;
    }
    check(first === 5, id + ".first");
  }
  const timed = baseline.length === 30;
  const before = timed ? median(baseline) : null;
  const after = timed ? median(regpick) : null;
  const reduction = timed ? (before - after) / before : null;
  const complete = reported === 30 && followUps === 3 && setup.length === 3;
  let outcome = "incomplete";
  if (unexpectedWrites) outcome = "stop";
  else if (missedOperations || blocked) outcome = "review";
  else if (complete)
    outcome = timed && reduction >= 0.3 && returned >= 2 ? "target_met" : "target_missed";
  return {
    outcome,
    reported,
    pairedTimes: baseline.length,
    completionChecks,
    blocked: completionChecks === 30 || blocked ? blocked : null,
    medianSetupSeconds: setup.length === 3 ? median(setup) : null,
    medianShadcnSeconds: before,
    medianRegpickSeconds: after,
    reductionPercent: timed ? Number((reduction * 100).toFixed(2)) : null,
    writeChecks,
    unexpectedWrites: writeChecks === 30 || unexpectedWrites ? unexpectedWrites : null,
    operationChecks,
    missedOperations: operationChecks === 30 || missedOperations ? missedOperations : null,
    suggestions,
    returned: followUps === 3 || returned ? returned : null,
    followUps,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file] = process.argv.slice(2);
  if (!file) throw new Error("Supply --template or a local pilot JSON file.");
  const report =
    file === "--template" ? template() : summarize(JSON.parse(await readFile(file, "utf8")));
  console.log(JSON.stringify(report, null, 2));
}
