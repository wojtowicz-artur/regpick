import { Effect } from "effect";
import { findComponent } from "@/domain/changeSet.js";
import type { PlanFlags } from "@/domain/models/intent.js";
import type { PreviewFile, PreviewResult } from "@/domain/models/results.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import type { Installation, noChanges } from "./changes.js";

export const previewInstallation = (
  command: "add" | "update",
  flags: PlanFlags,
  pending: Installation | ReturnType<typeof noChanges>,
) =>
  Effect.gen(function* () {
    const result: PreviewResult = {
      command,
      status: command === "add" ? "preview" : "up_to_date",
      components: [],
      skipped: pending.skipped,
      packages: { dependencies: [], devDependencies: [] },
      warnings: [],
    };
    if ("reason" in pending) {
      result.reason = pending.reason;
      return result;
    }

    const { plan, packages, warnings } = pending;
    if (command === "update") result.status = "updates_available";
    result.packages = packages;
    result.warnings = warnings;
    const fs = yield* FileSystemPort;
    const patcher = flags.diff ? yield* Effect.promise(() => import("diff")) : undefined;
    for (const change of plan.changes) {
      const { source, item } = change;
      const current = findComponent(plan.previous, plan.cwd, source, item.name)?.[1];
      const details: PreviewFile[] = [];
      const files = { created: 0, modified: 0, conflicts: 0, details };
      for (const file of change.files) {
        const entry: PreviewFile = { action: file.action, path: file.path };
        details.push(entry);
        if (file.action === "create") files.created++;
        if (file.action === "replace") files.modified++;
        if (file.action === "conflict") files.conflicts++;
        if (!patcher || file.action === "preserve" || file.action === "sync") continue;
        const old =
          file.before.hash === null ? "" : yield* fs.readFile(file.before.resolved, "utf8");
        entry.diff =
          patcher.createTwoFilesPatch(
            file.before.hash === null ? "/dev/null" : "a/" + file.path,
            "b/" + file.path,
            typeof old === "string" ? old : new TextDecoder().decode(old),
            file.content,
            undefined,
            undefined,
            { timeout: 1000, context: 3 },
          ) ?? null;
      }
      for (const path of change.detached) details.push({ action: "untrack", path });
      result.components.push({
        name: item.name,
        source,
        currentVersion: current?.version ?? null,
        availableVersion: item.version ?? null,
        files,
      });
    }
    return result;
  });
