import { Effect } from "effect";
import type { BaseReport, InspectionResult, RevisionState } from "@/domain/models/results.js";
import {
  BASE_DIRECTORY,
  LOCKFILE_NAME,
  type RegpickLockfile,
  type ComponentLockItem,
} from "@/domain/models/state.js";
import type { InstallationHistory } from "@/execution/history.js";
import { portableBaseNames } from "@/execution/portableBases.js";
import { readMergeBase } from "./merge.js";

function compareHead(history: InstallationHistory | undefined, path: string, hash: string | null) {
  if (!history) return Effect.succeed("unavailable" as const);
  return history.hash(path).pipe(
    Effect.match({
      onSuccess: (stored): RevisionState =>
        stored === null ? "missing" : stored === hash ? "matches" : "different",
      onFailure: () => "unavailable" as const,
    }),
  );
}

// Use the same storage and verification as --merge. Never fall back to a
// private copy for portable records or treat the working tree as an original.
export const inspectBases = (
  cwd: string,
  record: ComponentLockItem,
  details = false,
  revision?: { history?: InstallationHistory },
) =>
  Effect.gen(function* () {
    const storage = record.portableBases ? "portable" : "private";
    const files = yield* Effect.forEach(
      record.files,
      ({ path, hash }) =>
        Effect.gen(function* () {
          if (!hash || !/^[a-f0-9]{64}$/.test(hash))
            return { path, status: "unknown_hash" as const };
          const status = yield* readMergeBase(cwd, hash, record.portableBases).pipe(
            Effect.match({
              onSuccess: (base) =>
                base === undefined ? ("missing" as const) : ("verified" as const),
              onFailure: () => "unreadable" as const,
            }),
          );
          if (!revision || !record.portableBases) return { path, status };
          const head = yield* compareHead(revision.history, BASE_DIRECTORY + "/" + hash, hash);
          return { path, status, head };
        }),
      { concurrency: 8 },
    );
    return {
      storage,
      total: files.length,
      verified: files.filter((f) => f.status === "verified").length,
      unreadable: files.filter((f) => f.status === "unreadable").length,
      ...(details && { files }),
    } satisfies BaseReport;
  });

export const summarizeBases = (
  components: InspectionResult["components"],
  history: InstallationHistory | undefined,
  lockHash: string | null,
) =>
  Effect.gen(function* () {
    const lockfile = yield* compareHead(history, LOCKFILE_NAME, lockHash);
    let total = 0,
      verified = 0,
      portable = 0,
      committed = 0,
      skipped = 0;
    for (const component of components) {
      skipped += component.files.filter((file) => file.status === "skipped").length;
      const report = component.mergeBases;
      if (!report) continue;
      total += report.total;
      verified += report.verified;
      if (report.storage === "portable") {
        portable += report.verified;
        committed += report.files?.filter((file) => file.head === "matches").length ?? 0;
      }
    }
    return {
      total,
      verified,
      portable,
      committed,
      skipped,
      commit: history?.commit ?? null,
      lockfile,
      ready:
        total > 0 &&
        !skipped &&
        portable === total &&
        committed === total &&
        lockfile === "matches",
    };
  });

// HEAD presence says nothing about reachability from other branches. Keep
// this advisory separate from verification and checkout readiness.
export const unreferencedBases = (
  cwd: string,
  state: RegpickLockfile,
  history?: InstallationHistory,
) =>
  Effect.gen(function* () {
    const names = yield* portableBaseNames(cwd);
    if (!names?.length) return;
    const referenced = new Set<string>();
    for (const component of Object.values(state.components)) {
      if (!component.portableBases) continue;
      for (const file of component.files) if (file.hash) referenced.add(file.hash);
    }
    const extra = names.filter((name) => !referenced.has(name));
    if (!extra.length) return;
    return {
      total: extra.length,
      ...(history && {
        inHead: extra.filter((name) => history.has(BASE_DIRECTORY + "/" + name)).length,
      }),
    };
  });
