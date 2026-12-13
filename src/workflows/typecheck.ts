import type { TypecheckResult } from "@/domain/models/results.js";
import { checkProjectTypes } from "@/execution/typescript.js";
import type { Installation, noChanges } from "./changes.js";

// Check the actual mutations, including merged bytes. No patch reconstruction,
// second plugin execution or dependency installation is needed for previews.
export function checkTypes(
  pending: Installation | ReturnType<typeof noChanges>,
  option: true | string,
): TypecheckResult {
  const incomplete = (reason: string) => ({ status: "incomplete", reason }) as const;
  if (pending.skipped.length) return incomplete("Review skipped files first.");
  if ("reason" in pending) {
    return pending.reason === "no_updates"
      ? { status: "no_changes" }
      : incomplete("No components were selected for checking.");
  }
  const { plan, packages, documents } = pending;
  if (plan.changes.some((change) => change.files.some((file) => file.action === "conflict")))
    return incomplete("Resolve file conflicts first.");
  if (packages.dependencies.length || packages.devDependencies.length)
    return incomplete("Prepare the proposed dependencies before checking types.");
  if (documents.some((doc) => doc.resource === "json" && doc.content !== undefined))
    return incomplete("A JSON document would change. Check this plan in a separate project.");
  const sources = new Map<string, string>();
  for (const [file, write] of plan.mutations) {
    if (/\.css$/i.test(file.path)) continue;
    if (!/\.(?:[cm]?ts|tsx)$/i.test(file.path))
      return incomplete("Only TypeScript plans with optional CSS files are supported.");
    sources.set(file.id, write.content);
  }
  if (!sources.size) return incomplete("No TypeScript writes to check.");
  return checkProjectTypes(plan.cwd, option === true ? "tsconfig.json" : option, sources);
}
