import { Effect } from "effect";
import { computeHash } from "@/core/hash.js";
import type { ComponentChange, FileChange } from "@/domain/changeSet.js";
import type { MergeIssue } from "@/domain/merge.js";
import { createProjectCache } from "@/execution/cache.js";
import { readPortableBase, writePortableBase } from "@/execution/portableBases.js";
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
export const saveBases = (
  cwd: string,
  changes: readonly ComponentChange[],
  includePrivate = true,
) =>
  Effect.gen(function* () {
    const portable = new Map<string, string>();
    const local = new Map<string, string>();
    for (const change of changes) {
      const entries = change.record.portableBases ? portable : local;
      if (entries === local && !includePrivate) continue;
      const tracked = new Map(change.record.files.map((file) => [file.path, file.hash]));
      for (const file of change.files)
        if (tracked.get(file.path) === file.hash) entries.set(file.hash, file.content);
    }
    if (local.size) {
      const cache = yield* useCache(async () => createProjectCache(cwd));
      yield* Effect.forEach(
        local,
        ([hash, content]) => useCache(() => cache.write("base", hash, content)),
        { concurrency: 8, discard: true },
      );
    }
    yield* Effect.forEach(portable, ([hash, content]) => writePortableBase(cwd, hash, content), {
      concurrency: 8,
      discard: true,
    });
    return local.size + portable.size;
  });

export const readMergeBase = (cwd: string, hash: string | undefined, portable = false) =>
  Effect.gen(function* () {
    if (!hash) return;
    if (portable) return yield* readPortableBase(cwd, hash);
    const base = yield* useCache(() => createProjectCache(cwd).read("base", hash));
    return base !== undefined && computeHash(base) === hash ? base : undefined;
  });

export const mergeUpdates = (cwd: string, changes: ComponentChange[], reviewJsx = false) =>
  Effect.gen(function* () {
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
        const base = yield* readMergeBase(cwd, old.hash, change.previous?.portableBases);
        if (base === undefined) {
          files.push({ ...file, mergeIssue: "missing_base" });
          continue;
        }
        const local = yield* readPlannedFile(file);
        const { mergeText } = yield* Effect.promise(() => import("@/domain/merge.js"));
        const merged = mergeText(base, local, file.content);
        if ("issue" in merged) {
          const review = reviewJsx && merged.issue === "overlap" && /\.[jt]sx$/i.test(file.path);
          const suggestion = review
            ? (yield* Effect.promise(() => import("@/domain/jsxSuggestion.js"))).suggestJsx(
                base,
                local,
                file.content,
              )
            : undefined;
          files.push({ ...file, mergeIssue: merged.issue, ...(suggestion && { suggestion }) });
        } else if (merged.content === local) files.push({ ...file, action: "sync" });
        else files.push({ ...file, action: "merge", mergedContent: merged.content });
      }
      result.push({ ...change, files });
    }
    return result;
  });
