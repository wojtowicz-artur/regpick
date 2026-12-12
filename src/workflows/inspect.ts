import { Effect } from "effect";
import path from "node:path";
import { type AppError, ValidationError } from "@/core/errors.js";
import { JOURNAL_NAME, PROJECT_LOCK } from "@/domain/models/state.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { componentPackages, describeDependency, readDeclaredPackages } from "./dependencies.js";
import { planDependencies } from "@/domain/dependencies.js";
import { findComponent } from "@/domain/changeSet.js";
import { checkOwnership, inspectTargets } from "./targets.js";

export const inspectProject = (
  cwd: string,
  command: "status" | "doctor",
  readExternalAccess: Effect.Effect<boolean, AppError>,
) =>
  Effect.gen(function* () {
    // A project-local inspection needs no executable configuration or plugin modules.
    const allowOutside = yield* Effect.cached(readExternalAccess);
    const fs = yield* FileSystemPort;
    const prompt = yield* PromptPort;
    const lockfile = yield* LockfilePort;
    const state = yield* lockfile.read(cwd);
    let problems = 0;
    for (const file of [PROJECT_LOCK, JOURNAL_NAME]) {
      if (yield* fs.pathExists(path.join(cwd, file))) {
        problems++;
        yield* prompt.warn(
          `${file} present. A write may be active or interrupted. Check again after it completes.`,
        );
      }
    }
    yield* checkOwnership(cwd, state, state);
    const entries = Object.entries(state.components);
    if (!entries.length) yield* prompt.info("No components installed.");
    for (const [key, record] of entries) {
      yield* prompt.log(
        `${record.name ?? key} @ ${record.version ?? "unknown"} (${record.source ?? "missing registry source"})`,
      );
      if (!record.source) problems++;
      else if (command === "doctor") {
        for (const name of record.registryDependencies ?? []) {
          if (!findComponent(state, cwd, record.source, name)) {
            yield* prompt.warn(`Missing registry dependency: ${name}`);
            problems++;
          }
        }
      }
      const { snapshots } = yield* inspectTargets(
        cwd,
        record.files.map((file) => file.path),
        allowOutside,
      );
      for (const file of record.files) {
        const current = snapshots.get(file.path)!.hash;
        const status =
          current === null
            ? "missing"
            : !file.hash
              ? "unknown"
              : current === file.hash
                ? "clean"
                : "modified";
        if (status === "missing" || status === "unknown") problems++;
        if (command === "status" || status !== "clean")
          yield* prompt.log(`  ${status.padEnd(10)} ${file.path}`);
      }
      for (const file of record.skippedPaths ?? []) yield* prompt.log(`  skipped    ${file}`);
    }
    if (command === "doctor") {
      const {
        packages: missing,
        conflicts,
        unverified,
      } = planDependencies(componentPackages(state), yield* readDeclaredPackages(cwd));
      for (const issue of [...conflicts, ...unverified])
        yield* prompt.warn(describeDependency(issue));
      problems += conflicts.length;
      for (const spec of [...missing.dependencies, ...missing.devDependencies]) {
        yield* prompt.warn(`Undeclared package in package.json: ${spec}`);
        problems++;
      }
      if (problems)
        return yield* new ValidationError({
          message: `Found ${problems} project issue(s). Review the entries above.`,
        });
      yield* prompt.success("Project checks passed.");
    }
  });
