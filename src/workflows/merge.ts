import { Effect } from "effect";
import { computeHash } from "@/core/hash.js";
import type { ComponentChange, FileChange } from "@/domain/changeSet.js";
import type { MergeIssue } from "@/domain/merge.js";
import { createProjectCache } from "@/execution/cache.js";
import { useCache } from "./cache.js";
import { readPlannedFile } from "./diff.js";

const reasons: Record<MergeIssue, string> = {
  untracked: "file was never tracked",
  deleted: "file was deleted locally",
  missing_base: "no verified merge base",
  unsupported: "expected UTF-8 text",
  too_large: "merge limit exceeded",
  overlap: "overlapping edits",
};

export function describeFile(file: { path: string; mergeIssue?: MergeIssue }) {
  return file.mergeIssue ? `${file.path} (${reasons[file.mergeIssue]})` : file.path;
}

// Save only the post-transform registry content corresponding to a tracked
// hash. Never populate a missing base with the user's working copy.
export const saveBases = (cwd: string, changes: readonly ComponentChange[]) =>
  Effect.gen(function* () {
    const cache = yield* useCache(async () => createProjectCache(cwd));
    const bases = new Map<string, string>();
    for (const change of changes) {
      const tracked = new Map(change.record.files.map((file) => [file.path, file.hash]));
      for (const file of change.files)
        if (tracked.get(file.path) === file.hash) bases.set(file.hash, file.content);
    }
    yield* Effect.forEach(
      bases,
      ([hash, content]) => useCache(() => cache.write("base", hash, content)),
      { concurrency: 8, discard: true },
    );
    return bases.size;
  });

export const mergeUpdates = (cwd: string, changes: ComponentChange[]) =>
  Effect.gen(function* () {
    const cache = yield* useCache(async () => createProjectCache(cwd));
    const result: ComponentChange[] = [];
    for (const change of changes) {
      const previous = new Map(change.previous?.files.map((file) => [file.path, file]));
      const files: FileChange[] = [];
      for (const file of change.files) {
        if (file.action !== "conflict") {
          files.push(file);
          continue;
        }
        const old = previous.get(file.path);
        if (!old || file.before.hash === null) {
          files.push({ ...file, mergeIssue: !old ? "untracked" : "deleted" });
          continue;
        }
        const hash = old.hash;
        const base = hash ? yield* useCache(() => cache.read("base", hash)) : undefined;
        if (base === undefined || computeHash(base) !== hash) {
          files.push({ ...file, mergeIssue: "missing_base" });
          continue;
        }
        const local = yield* readPlannedFile(file);
        const { mergeText } = yield* Effect.promise(() => import("@/domain/merge.js"));
        const merged = mergeText(base, local, file.content);
        if ("issue" in merged) files.push({ ...file, mergeIssue: merged.issue });
        else if (merged.content === local) files.push({ ...file, action: "sync" });
        else files.push({ ...file, action: "merge", mergedContent: merged.content });
      }
      result.push({ ...change, files });
    }
    return result;
  });
