import type { PreviewFile } from "./models/preview.js";

// Preview producers and review consumers must agree on what each counter means.
// A merge contributes to modified files, and detaching a file never writes it.
export function countPreviewFiles(details: readonly PreviewFile[]) {
  let created = 0,
    modified = 0,
    conflicts = 0,
    merges = 0,
    missingBases = 0,
    detached = 0;
  for (const file of details) {
    if (file.mergeIssue === "missing_base") missingBases++;
    switch (file.action) {
      case "create":
        created++;
        break;
      case "merge":
        merges++;
        modified++;
        break;
      case "replace":
        modified++;
        break;
      case "conflict":
        conflicts++;
        break;
      case "untrack":
        detached++;
        break;
      case "preserve":
      case "sync":
        break;
      default:
        file.action satisfies never;
    }
  }
  return { created, modified, conflicts, merges, missingBases, detached };
}
