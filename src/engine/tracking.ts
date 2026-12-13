import type { ComponentChange } from "@/domain/changeSet.js";
import type { TrackingFile } from "@/domain/models/results.js";

// Verification is independent of where the host obtained the file hashes.
// A Git proof can establish the original while leaving a modified working copy.
export function classifyTracking(change: ComponentChange, commit?: string) {
  const { previous, detached } = change;
  const stored = new Map(previous?.files.map((file) => [file.path, file.hash]));
  const files = change.files.map((file): TrackingFile => {
    const local =
      file.before.hash === null
        ? "missing"
        : file.before.hash === file.hash
          ? "unchanged"
          : "modified";
    const proof = commit ? file.before.installationHash : file.before.hash;
    const evidence = previous
      ? stored.get(file.path) === file.hash
        ? "already_tracked"
        : "mismatch"
      : local === "missing"
        ? "missing"
        : proof === null
          ? "not_in_commit"
          : proof !== file.hash
            ? "mismatch"
            : commit
              ? "git"
              : "working_tree";
    return {
      path: file.path,
      local,
      evidence,
      ...(file.shadcnTransform && { shadcnTransform: file.shadcnTransform }),
      ...(file.needsInstallationCommit && !previous && { needsInstallationCommit: true }),
    };
  });
  const blockReason = !files.length
    ? "no_files"
    : previous && (detached.length || previous.skippedPaths?.length)
      ? "paths_changed"
      : files.some((file) => ["missing", "not_in_commit", "mismatch"].includes(file.evidence))
        ? "unverified_files"
        : undefined;
  if (blockReason) return { files, action: "blocked", blockReason } as const;
  if (previous) return { files, action: "already_tracked" } as const;
  // Tracking is metadata-only. The writer never receives source mutations.
  const verified: ComponentChange = {
    ...change,
    files: change.files.map((file) => ({ ...file, action: "preserve" })),
    record: { ...change.record, ...(commit && { trackedFrom: commit }) },
  };
  return { files, action: "track", verified } as const;
}
