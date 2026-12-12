import { Effect } from "effect";
import path from "node:path";
import type { AppError } from "@/core/errors.js";
import { indexComponents } from "@/domain/changeSet.js";
import { planDependencies } from "@/domain/dependencies.js";
import type { InspectionResult } from "@/domain/models/results.js";
import { JOURNAL_NAME, PROJECT_LOCK } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { componentPackages, readDeclaredPackages } from "./dependencies.js";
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
    const lockfile = yield* LockfilePort;
    const { value: state } = yield* lockfile.read(cwd);
    const result: InspectionResult = {
      command,
      status: "ok",
      components: [],
      issues: [],
      warnings: [],
    };
    const { issues } = result;
    for (const file of [PROJECT_LOCK, JOURNAL_NAME]) {
      if (yield* fs.pathExists(path.join(cwd, file)))
        issues.push({ code: "pending_operation", path: file });
    }
    yield* checkOwnership(cwd, state, state);
    const bySource = indexComponents(state, cwd);
    const { snapshots } = yield* inspectTargets(
      cwd,
      Object.values(state.components).flatMap((record) => record.files.map((file) => file.path)),
      allowOutside,
    );
    for (const [key, record] of Object.entries(state.components)) {
      const component = { name: record.name ?? key, source: record.source ?? null };
      if (!record.source) issues.push({ code: "missing_source", component });
      else if (command === "doctor") {
        for (const name of record.registryDependencies ?? []) {
          if (!bySource(record.source).has(name))
            issues.push({ code: "missing_registry_dependency", component, dependency: name });
        }
      }
      const files: InspectionResult["components"][number]["files"] = [];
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
        if (status === "missing" || status === "unknown")
          issues.push({
            code: status === "missing" ? "missing_file" : "unknown_hash",
            component,
            path: file.path,
          });
        files.push({ path: file.path, status });
      }
      for (const file of record.skippedPaths ?? []) files.push({ path: file, status: "skipped" });
      result.components.push({ ...component, version: record.version ?? null, files });
    }
    if (command === "doctor") {
      const { packages, conflicts, unverified } = planDependencies(
        componentPackages(state),
        yield* readDeclaredPackages(cwd),
      );
      for (const issue of conflicts) issues.push({ code: "dependency_conflict", ...issue });
      result.warnings.push(...unverified);
      for (const spec of [...packages.dependencies, ...packages.devDependencies])
        issues.push({ code: "missing_package", spec });
    }
    return issues.length ? { ...result, status: "issues_found" as const } : result;
  });
