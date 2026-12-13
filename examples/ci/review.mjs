// Pipe the update result to stdin and pass a local doctor result with --doctor.
// Only share the validated summary. Never upload either CLI result.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { reviewTable, summarizeCandidate, summarizeProject } from "regpick/review";

const { values } = parseArgs({
  options: {
    doctor: { type: "string" },
    project: { type: "string" },
    owner: { type: "string" },
    export: { type: "boolean" },
    collect: { type: "string" },
    "candidate-id": { type: "string" },
  },
});

async function aggregate(rosterFile) {
  const roster = JSON.parse(await readFile(rosterFile, "utf8"));
  if (!Array.isArray(roster) || !roster.length)
    throw new Error("Provide an array of expected projects.");
  return Promise.all(
    roster.map(async ({ project, owner, artifact }) => {
      if (typeof project !== "string" || typeof owner !== "string" || typeof artifact !== "string")
        throw new Error("Expected project, owner and artifact for each project.");
      let summary;
      try {
        summary = JSON.parse(
          await readFile(path.resolve(path.dirname(rosterFile), artifact), "utf8"),
        );
      } catch {
        // Retain a row for each unavailable or malformed response.
      }
      return { project, owner, summary };
    }),
  );
}

async function fromCli() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) input += chunk;
  let result;
  try {
    result = JSON.parse(input);
  } catch {
    /* A missing or malformed response is unassessed. */
  }
  let doctor;
  try {
    if (values.doctor) doctor = JSON.parse(await readFile(values.doctor, "utf8"));
  } catch {
    // Still show upstream changes when the local check failed to produce JSON.
  }
  return [
    {
      project: values.project ?? "Current project",
      owner: values.owner ?? "Maintainers",
      summary:
        result?.candidateId || values["candidate-id"]
          ? summarizeCandidate(result, doctor)
          : summarizeProject(result, doctor),
    },
  ];
}

if (values.collect && (values.export || values.doctor))
  throw new Error("Use --collect separately from --doctor and --export.");
const projects = values.collect ? await aggregate(values.collect) : await fromCli();
const report = reviewTable(projects, values["candidate-id"], {
  requireDoctor: true,
  requireExternalRevisions: values["candidate-id"] !== undefined,
});
process.stdout.write(values.export ? JSON.stringify(projects[0].summary) + "\n" : report.markdown);
process.exitCode = report.ok ? 0 : 1;
