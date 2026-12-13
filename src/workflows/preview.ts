import { Effect } from "effect";
import type { ComponentChange } from "@/domain/changeSet.js";
import { registryIdentity } from "@/domain/namespaces.js";
import type { PlanFlags } from "@/domain/models/intent.js";
import type { PreviewFile, PreviewResult } from "@/domain/models/results.js";
import { documentView } from "./documents.js";
import { fileDiff } from "./diff.js";
import type { Installation, noChanges } from "./changes.js";

// Count namespaces separately even though components.json uses one graph.
// Keep registry URLs and component names out of the coverage summary.
export function checkedScope(bases: readonly ComponentChange[]) {
  const sources = new Set(bases.map(({ source, item }) => registryIdentity(source, item.name)));
  return { components: bases.length, registries: sources.size };
}

export const previewInstallation = (
  command: "add" | "update",
  flags: PlanFlags & { explain?: boolean },
  pending: Installation | ReturnType<typeof noChanges>,
) =>
  Effect.gen(function* () {
    const components: PreviewResult["components"] = [];
    const changes = "plan" in pending ? pending.plan.changes : [];
    for (const change of changes) {
      const { source, item } = change;
      const details: PreviewFile[] = [];
      const files = { created: 0, modified: 0, conflicts: 0, details };
      for (const file of change.files) {
        const patch = flags.diff && file.action !== "preserve" && file.action !== "sync";
        details.push({
          action: file.action,
          path: file.path,
          ...(file.mergeIssue && { mergeIssue: file.mergeIssue }),
          ...(flags.diff && file.suggestion && { suggestion: file.suggestion }),
          ...(patch && { diff: yield* fileDiff(file) }),
        });
        if (file.action === "create") files.created++;
        if (file.action === "replace" || file.action === "merge") files.modified++;
        if (file.action === "conflict") files.conflicts++;
      }
      for (const path of change.detached) details.push({ action: "untrack", path });
      components.push({
        name: item.name,
        source,
        currentVersion: change.previous?.version ?? null,
        ...(change.record.portableBases && { portableBases: true }),
        availableVersion: item.version ?? null,
        ...(change.registryDependencies && { registryDependencies: change.registryDependencies }),
        files,
      });
    }
    const summary =
      "reason" in pending
        ? {
            reason: pending.reason,
            packages: { dependencies: [], devDependencies: [] },
            warnings: [],
          }
        : { packages: pending.packages, warnings: pending.warnings };
    const typecheck = flags.typecheck
      ? (yield* Effect.promise(() => import("./typecheck.js"))).checkTypes(pending, flags.typecheck)
      : undefined;
    const data = {
      ...(typecheck && { typecheck }),
      components,
      skipped: pending.skipped,
      ...summary,
      ...("documents" in pending && documentView(pending.documents, flags.diff)),
    };
    if (command === "add") return { command, status: "preview", ...data } satisfies PreviewResult;
    return {
      command,
      scope: checkedScope(pending.bases),
      // The published v1 schema rejects unknown keys. Include local metadata
      // only on explicit request, even for an empty comparison.
      ...(flags.explain && {
        provenance: pending.bases.map(({ source, item, files, sourcePlugin, changed }) => ({
          component: item.name,
          source,
          adapter: item.sourceMeta.type ?? "unknown",
          version: item.version ?? null,
          changed,
          plugins: [
            ...(sourcePlugin ? [sourcePlugin] : []),
            ...(item.resourceOrigins ?? []),
            ...files.flatMap((file) => file.transforms ?? []),
          ],
        })),
      }),
      ...pending.candidate,
      ...((!typecheck || typecheck.status === "passed") &&
        "planId" in pending &&
        pending.planId && { planId: pending.planId }),
      status: changes.length ? "updates_available" : "up_to_date",
      ...data,
    } satisfies PreviewResult;
  });
