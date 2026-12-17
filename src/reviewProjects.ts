import { Effect, Result, Schema as S } from "effect";
import path from "node:path";
import { createRegpick } from "./client.js";
import { ValidationError } from "./core/errors.js";
import { decodeUtf8, parseJsonText } from "./core/text.js";
import type { ReviewIntent } from "./domain/models/intent.js";
import { FileSystemPort } from "./execution/fs/port.js";
import { readSummary, summarizeReadiness } from "./review/evidence.js";
import { assessRoster, type CheckedProject } from "./review/readiness.js";
import { readCandidateFile } from "./project/candidate.js";
import { renderReadinessMarkdown } from "./review/readinessMarkdown.js";

const label = S.NonEmptyString.check(S.isTrimmed(), S.isPattern(/^[^\p{Cc}]+$/u));
const fields = { project: label, owner: label, profile: S.optionalKey(label) };
const entry = S.Union([
  S.Struct({ ...fields, cwd: label, registry: label }),
  S.Struct({ ...fields, artifact: label }),
]);
const decodeEntry = S.decodeUnknownResult(entry, { onExcessProperty: "error" });

function parseRoster(input: unknown) {
  if (!Array.isArray(input) || !input.length)
    throw new ValidationError({ message: "Expected a non-empty JSON array of projects." });
  const names = new Set<string>();
  return input.map((value, i) => {
    const result = decodeEntry(value);
    if (Result.isFailure(result))
      throw new ValidationError({
        message: `Invalid project at row ${i + 1}. Provide project, owner, optional profile and either cwd with registry or artifact.`,
      });
    const row = result.success;
    if (names.has(row.project))
      throw new ValidationError({
        message: `Duplicate project at row ${i + 1}. Use unique project names.`,
      });
    names.add(row.project);
    return row;
  });
}

function readJson(file: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(file);
    if (!target.exists || !target.regular) return yield* Effect.fail("unreadable" as const);
    const bytes = yield* fs.readFile(target.resolved);
    return yield* Effect.try({
      try: () => parseJsonText(decodeUtf8(bytes)),
      catch: () => "invalid-json" as const,
    });
  });
}

export function reviewProjects({ roster, flags }: ReviewIntent, signal?: AbortSignal) {
  return Effect.gen(function* () {
    const file = path.resolve(flags.cwd, roster);
    const base = path.dirname(file);
    const input = yield* readJson(file).pipe(
      Effect.mapError(
        () =>
          new ValidationError({ message: "Cannot read project roster. Supply a local JSON file." }),
      ),
    );
    const projects = yield* Effect.try({
      try: () => parseRoster(input),
      catch: (error) => error as ValidationError,
    });
    const candidate = path.resolve(flags.cwd, flags.candidate);
    const { id } = yield* readCandidateFile(flags.cwd, flags.candidate);
    const rows: CheckedProject[] = [];
    // Keep compiler work sequential. Every expected project contributes one row.
    for (const [index, row] of projects.entries()) {
      // Identify the trusted roster row without echoing paths or artifact contents.
      const warn = (message: string) =>
        process.stderr.write(`Review row ${index + 1}: ${message}\n`);
      const { project, owner, profile } = row;
      const summary =
        "artifact" in row
          ? yield* readJson(path.resolve(base, row.artifact)).pipe(
              Effect.map((value) => {
                const artifact = readSummary(value);
                if (!artifact)
                  warn("Expected a version 4 readiness summary. Regenerate the CI artifact.");
                return artifact;
              }),
              Effect.catch((error) =>
                Effect.sync(() => {
                  warn(
                    error === "invalid-json"
                      ? "Invalid JSON. Regenerate the CI artifact."
                      : "Cannot read the CI artifact. Check its path relative to the roster.",
                  );
                  return undefined;
                }),
              ),
            )
          : yield* Effect.tryPromise({
              try: async () => {
                const client = createRegpick({
                  cwd: path.resolve(base, row.cwd),
                  offline: flags.offline,
                  signal,
                });
                const preview = await client.planUpdate({
                  registry: row.registry,
                  candidate,
                  merge: true,
                  explain: true,
                  typecheck: true,
                });
                const doctor = await client.doctor({ bases: true });
                if (preview.status === "error")
                  warn(
                    "Preview failed. Check the installed registry and run regpick help update in the checkout.",
                  );
                if (doctor.status === "error")
                  warn("Project inspection failed. Run regpick doctor --bases in the checkout.");
                return readSummary(summarizeReadiness(preview, doctor));
              },
              catch: () => new ValidationError({ message: "Project review failed." }),
            }).pipe(
              Effect.catch(() =>
                Effect.sync(() => {
                  warn("Project review failed. Check the checkout and its configuration.");
                  return undefined;
                }),
              ),
            );
      rows.push({ project, owner, profile, summary });
    }
    const report = assessRoster(rows, id);
    process.stdout.write(
      flags.format === "json"
        ? JSON.stringify(report) + "\n"
        : renderReadinessMarkdown(report, { maxRows: flags.maxRows }),
    );
    return { command: "review", ok: report.ok } as const;
  });
}
