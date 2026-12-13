import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { TrackIntent } from "@/domain/models/intent.js";
import type { TrackingFile, TrackingResult } from "@/domain/models/results.js";
import { type ComponentLockItem } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import type { InstallationHistory } from "@/execution/history.js";
import { trackingExecution } from "@/engine/executionPlan.js";
import { classifyTracking } from "@/engine/tracking.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { configIdentity } from "./approval.js";
import { loadSelection } from "./selection.js";
import { planInstallation, prepareChanges } from "@/workflows/changes.js";
import { documentView } from "@/workflows/documents.js";
import { fileDiff } from "@/workflows/diff.js";
import { readMergeBase } from "@/workflows/merge.js";
import { inspectTargets } from "@/workflows/targets.js";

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
      const review = classifyTracking(change, history?.commit);
      for (const [index, file] of change.files.entries()) {
        if (file.before.resolved !== path.resolve(root, file.path))
          return yield* new ValidationError({
            message: "Cannot track a symlinked target at " + file.path + ".",
          });
        const facts = review.files[index];
        files.push(
          flags.diff && facts.local !== "unchanged"
            ? { ...facts, diff: yield* fileDiff(file) }
            : facts,
        );
      }
      const { action, blockReason } = review;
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
      if (review.action === "track") changes.push(review.verified);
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
    const installation =
      status === "ready" ? yield* planInstallation(cwd, previous.value, changes) : undefined;
    const documents = installation?.documents ?? [];
    const executionPlan = trackingExecution(candidates, documents);
    if (executionPlan instanceof ValidationError) return yield* executionPlan;
    return {
      result: { ...result, ...documentView(documents) },
      previous,
      next: installation?.plan.next,
      changes,
      candidates,
      executionPlan,
      config: configIdentity(config),
    };
  });

export type TrackingPlan = Effect.Success<ReturnType<typeof planTracking>>;
