import { Effect } from "effect";
import path from "node:path";
import type { AppError } from "@/core/errors.js";
import { installedGraph } from "@/domain/registryGraph.js";
import { fileStatus } from "@/engine/files.js";
import { planPackageResources } from "@/engine/resourcePlan.js";
import type { InspectionResult } from "@/domain/models/results.js";
import { JOURNAL_NAME, PROJECT_LOCK } from "@/domain/models/state.js";
import { baseHistory } from "@/execution/history.js";
import { inspectBases, summarizeBases, unreferencedBases } from "./bases.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { readDeclaredPackages } from "./dependencies.js";
import { prepareResources } from "./resources.js";
import { inspectTargets } from "./targets.js";

export const inspectProject = (
  cwd: string,
  command: "status" | "doctor",
  readExternalAccess: Effect.Effect<boolean, AppError>,
  bases = false,
  signal?: AbortSignal,
) =>
  Effect.gen(function* () {
    // A project-local inspection needs no executable configuration or plugin modules.
    const allowOutside = yield* Effect.cached(readExternalAccess);
    const fs = yield* FileSystemPort;
    const lockfile = yield* LockfilePort;
    const { value: state, hash } = yield* lockfile.read(cwd);
    const revision =
      command === "doctor" && bases ? { history: yield* baseHistory(cwd, signal) } : undefined;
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
    const { resources, documents } = yield* prepareResources(cwd, state, state, "inspect");
    for (const doc of documents)
      for (const change of doc.changes) {
        const { path, owners, action } = change;
        if (action !== "keep_modified") continue;
        if ("pointer" in change)
          issues.push({ code: "json_property_drift", path, pointer: change.pointer, owners });
        else
          issues.push({
            code: "css_variable_drift",
            path,
            selector: change.selector,
            name: change.name,
            owners,
          });
      }
    const { snapshots } = yield* inspectTargets(
      cwd,
      Object.values(state.components).flatMap((record) => record.files.map((file) => file.path)),
      allowOutside,
    );
    for (const [key, record] of Object.entries(state.components)) {
      const component = { name: record.name ?? key, source: record.source ?? null };
      if (!record.source) issues.push({ code: "missing_source", component });
      const files: InspectionResult["components"][number]["files"] = [];
      const report =
        command === "doctor" && (revision || record.portableBases)
          ? yield* inspectBases(cwd, record, true, revision)
          : undefined;
      for (const [index, file] of record.files.entries()) {
        const current = snapshots.get(file.path)!.hash;
        const status = fileStatus(file.hash, current);
        if (status === "missing" || status === "unknown")
          issues.push({
            code: status === "missing" ? "missing_file" : "unknown_hash",
            component,
            path: file.path,
          });
        if (command === "doctor" && record.portableBases && file.hash) {
          const state = report?.files?.[index].status;
          if (state !== "verified")
            issues.push({
              code: state === "missing" ? "missing_portable_base" : "invalid_portable_base",
              component,
              path: file.path,
            });
        }
        files.push({ path: file.path, status });
      }
      for (const file of record.skippedPaths ?? []) files.push({ path: file, status: "skipped" });
      result.components.push({
        ...component,
        version: record.version ?? null,
        files,
        ...(revision && report && { mergeBases: report }),
      });
    }
    if (command === "doctor") {
      const graph = installedGraph(cwd, state);
      for (const issue of graph.missing)
        issues.push({ code: "missing_registry_dependency", ...issue });
      for (const issue of graph.cycles) issues.push({ code: "dependency_cycle", ...issue });
      const { packages, conflicts, unverified } = planPackageResources(
        resources.packages,
        yield* readDeclaredPackages(cwd),
      );
      for (const issue of conflicts) issues.push({ code: "dependency_conflict", ...issue });
      result.warnings.push(...unverified);
      for (const spec of [...packages.dependencies, ...packages.devDependencies])
        issues.push({ code: "missing_package", spec });
    }
    const report: InspectionResult = {
      ...result,
      ...(issues.length && { status: "issues_found" as const }),
      ...(revision && {
        mergeBases: yield* summarizeBases(result.components, revision.history, hash),
      }),
    };
    // Only the human CLI runs this optional inventory. Keep the public
    // inspection result and the work done by JSON and SDK clients unchanged.
    const inventory =
      revision && !issues.some((issue) => issue.code === "pending_operation")
        ? unreferencedBases(cwd, state, revision.history)
        : Effect.succeed(undefined);
    return { result: report, inventory };
  });
