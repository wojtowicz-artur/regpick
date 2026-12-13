import path from "node:path";
import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { TrackIntent } from "@/domain/models/intent.js";
import type { TrackingFile, TrackingResult } from "@/domain/models/results.js";
import { JOURNAL_NAME, type ComponentLockItem } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import type { InstallationHistory } from "@/execution/history.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { loadSelection } from "./add/steps.js";
import { planInstallation, prepareChanges } from "./changes.js";
import { fileDiff, readPlannedFile } from "./diff.js";
import { readMergeBase, saveBases } from "./merge.js";
import { inspectTargets } from "./targets.js";

export const assertNoPendingOperation = (cwd: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    if (yield* fs.pathExists(path.join(cwd, JOURNAL_NAME)))
      return yield* new ValidationError({
        message: "Resolve the pending operation before tracking files or applying a reviewed plan.",
      });
  });

const inspectBases = (cwd: string, existing: ComponentLockItem) =>
  Effect.gen(function* () {
    const storage = existing.portableBases ? ("portable" as const) : ("private" as const);
    const states = yield* Effect.forEach(
      existing.files,
      (file) =>
        readMergeBase(cwd, file.hash, existing.portableBases).pipe(
          Effect.match({
            onSuccess: (base) => (base === undefined ? "missing" : "verified"),
            onFailure: () => "unreadable",
          }),
        ),
      { concurrency: 8 },
    );
    return {
      storage,
      total: states.length,
      verified: states.filter((state) => state === "verified").length,
      unreadable: states.filter((state) => state === "unreadable").length,
    };
  });

export const planTracking = (intent: TrackIntent, history?: InstallationHistory) =>
  Effect.gen(function* () {
    const { flags } = intent;
    const { cwd } = flags;
    const config = yield* ConfigTag;
    const { items, source, installed, previous } = yield* loadSelection(intent);
    const plan = yield* buildInstallPlan(items, cwd, config);
    const { snapshots } = yield* inspectTargets(
      cwd,
      plan.plannedWrites.map((write) => write.absoluteTarget),
      Effect.succeed(false),
    );
    if (history)
      yield* Effect.forEach(
        plan.plannedWrites.filter(({ item }) => !installed.has(item.name)),
        ({ relativeTarget, absoluteTarget }) =>
          Effect.map(history.hash(relativeTarget), (hash) => {
            snapshots.get(absoluteTarget)!.installationHash = hash;
          }),
        { concurrency: 8, discard: true },
      );
    const candidates = yield* prepareChanges(
      "track",
      flags,
      installed,
      source,
      plan,
      [],
      snapshots,
    );
    const changes: ComponentChange[] = [];
    const components: TrackingResult["components"] = [];
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    for (const change of candidates) {
      const { item, previous: existing } = change;
      const files: TrackingFile[] = [];
      const stored = new Map(existing?.files.map((file) => [file.path, file.hash]));
      for (const file of change.files) {
        if (file.before.resolved !== path.resolve(root, file.path))
          return yield* new ValidationError({
            message: "Cannot track a symlinked target at " + file.path + ".",
          });
        const local =
          file.before.hash === null
            ? "missing"
            : file.before.hash === file.hash
              ? "unchanged"
              : "modified";
        const proof = history ? file.before.installationHash : file.before.hash;
        const evidence = existing
          ? stored.get(file.path) === file.hash
            ? "already_tracked"
            : "mismatch"
          : local === "missing"
            ? "missing"
            : proof === null
              ? "not_in_commit"
              : proof !== file.hash
                ? "mismatch"
                : history
                  ? "git"
                  : "working_tree";
        files.push({
          path: file.path,
          local,
          evidence,
          ...(file.shadcnTransform && { shadcnTransform: file.shadcnTransform }),
          ...(file.needsInstallationCommit && !existing && { needsInstallationCommit: true }),
          ...(flags.diff && local !== "unchanged" && { diff: yield* fileDiff(file) }),
        });
      }
      const blockReason = !files.length
        ? "no_files"
        : existing && (change.detached.length > 0 || existing.skippedPaths?.length)
          ? "paths_changed"
          : files.some((file) => ["missing", "not_in_commit", "mismatch"].includes(file.evidence))
            ? "unverified_files"
            : undefined;
      const action = blockReason ? "blocked" : existing ? "already_tracked" : "track";
      components.push({
        source,
        name: item.name,
        files,
        action,
        ...(blockReason && { blockReason }),
        ...(existing && { existingBases: yield* inspectBases(cwd, existing) }),
        dependencies: item.dependencies ?? [],
        devDependencies: item.devDependencies ?? [],
        registryDependencies: item.registryDependencies ?? [],
      });
      if (action === "track") {
        // No source-file mutation may enter the metadata-only commit.
        changes.push({
          ...change,
          files: change.files.map((file) => ({ ...file, action: "preserve" as const })),
          record: { ...change.record, ...(history && { trackedFrom: history.commit }) },
        });
      }
    }
    const status = components.some((component) => component.action === "blocked")
      ? "unverified"
      : changes.length
        ? "ready"
        : "already_tracked";
    const result: TrackingResult = {
      command: "track",
      status,
      commit: history?.commit ?? null,
      components,
      bases: flags.portable ? "portable" : "private",
    };
    const next =
      status === "ready"
        ? (yield* planInstallation(cwd, previous.value, changes)).plan.next
        : undefined;
    return { result, previous, next, changes };
  });

type TrackingPlan = Effect.Success<ReturnType<typeof planTracking>>;

export const applyTracking = (
  { flags: { cwd, yes } }: TrackIntent,
  { result, next, previous, changes }: TrackingPlan,
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    if (result.status === "unverified")
      return yield* new ValidationError({
        message:
          "Could not verify every original. Supply the installation commit and matching registry files. Nothing was tracked.",
      });
    if (!next) return yield* prompt.info("The selected files are already tracked.");
    if (
      !yes &&
      !(yield* prompt.confirm({
        message: "Save the verified registry originals and lock records?",
        initialValue: false,
      }))
    )
      return yield* new UserCancelled({ message: "Tracking cancelled." });
    for (const change of changes) for (const file of change.files) yield* readPlannedFile(file);
    yield* assertNoPendingOperation(cwd);
    const lock = yield* LockfilePort;
    if ((yield* lock.read(cwd)).hash !== previous.hash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry track.",
      });
    // One conditional atomic state write. Immutable cache entries may safely
    // outlive a failed write, and no source, package manager or journal is touched.
    yield* saveBases(cwd, changes);
    yield* lock.write(cwd, next, previous.hash);
    yield* prompt.success("Tracking " + countLabel(changes.length, "component") + ".");
  });
