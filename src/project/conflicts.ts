import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { proposedOwners } from "@/domain/resources.js";
import { buildChangeSet } from "@/domain/changeSet.js";
import { installationGraph, installationPackages } from "@/workflows/changes.js";
import { checkedResources } from "@/workflows/resources.js";
import { reviewDocuments } from "@/workflows/documents.js";
import type { ConflictReview, ResourceConflict } from "@/sdk/project.js";
import type { Operation } from "./contract.js";
import type { InstallationInput } from "./installation.js";
import { fileQuestion, startReview } from "./replay.js";

// Inspect the proposed selection before file answers prune any dependencies.
// No file action, executable command or approval is produced by this pass.
export const collectConflicts = (
  request: Extract<Operation, { kind: "add" | "update" }>,
  input: InstallationInput,
) =>
  Effect.gen(function* () {
    const conflicts: ResourceConflict[] = [];
    const counts = { file: 0, "css-variable": 0, "json-property": 0, package: 0 };
    const empty = {
      status: "reviewed",
      version: 1,
      total: 0,
      counts,
      conflicts,
      unverifiedPackages: [],
    } as const;
    const started = yield* startReview(request, input);
    if ("reason" in started) return empty;
    const { session, review, draftId } = started;
    const changes = review.changes().filter((change) => change.changed);
    if (!changes.length) return empty;
    const questions = review.questions();
    for (const { id, component, file } of questions)
      conflicts.push({
        kind: "file",
        id,
        component: component.item.name,
        path: file.path,
        reason: file.mergeIssue ?? "local",
      });

    const { cwd } = input;
    const { previous } = session;
    const { next } = buildChangeSet(cwd, previous, changes, new Date().toISOString());
    const resources = yield* checkedResources(cwd, previous, next, (yield* ConfigTag).install);
    conflicts.push(...(yield* reviewDocuments(cwd, resources)));
    const graph = yield* installationGraph(cwd, next, previous);
    const packages = yield* installationPackages(cwd, graph, resources, changes);
    for (const { package: name, reason } of packages.conflicts)
      if (reason !== "unverified")
        conflicts.push({
          kind: "package",
          name,
          reason,
          owners: proposedOwners(resources.packages.get(name)!),
        });
    for (const conflict of conflicts) counts[conflict.kind]++;
    return {
      ...empty,
      total: conflicts.length,
      unverifiedPackages: packages.unverified.map((issue) => issue.package),
      ...(questions.length && {
        draft: {
          status: "needs_decision",
          draftId: draftId(),
          replay: { version: 1, request, answers: [] },
          questions: questions.map(fileQuestion),
        },
      }),
    } as const satisfies ConflictReview;
  });
