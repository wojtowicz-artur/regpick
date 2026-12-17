import { LockfileReader } from "@/execution/lockfile/reader.js";
import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import type { JournalEntry } from "@/execution/journal/schema.js";
import { LockfileWriter } from "@/execution/lockfile/service.js";
import { FileSystemPort } from "@/execution/fs/port.js";

type RecoveryAction =
  | "rollback_files"
  | "rollback_full"
  | "warn_deps_incomplete"
  | "cleanup_journal";

function determineRecoveryAction(
  entry: Pick<JournalEntry, "lastCompletedStep" | "installDependencies">,
): RecoveryAction {
  switch (entry.lastCompletedStep) {
    case "write_journal":
      return "rollback_files";
    case "commit_files":
      return "rollback_full";
    case "commit_lockfile":
      return entry.installDependencies ? "warn_deps_incomplete" : "cleanup_journal";
    case "reconcile_deps":
      return "cleanup_journal";
  }
}

export type RecoveryReporter = {
  warn: (message: string) => Effect.Effect<void>;
  success: (message: string) => Effect.Effect<void>;
};

export const recoverPending = (cwd: string, report: RecoveryReporter) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const pending = yield* journal.read(cwd);
    if (!pending) return;
    const { entry, revision } = pending;

    const fs = yield* FileSystemPort;
    const reader = yield* LockfileReader;
    const lockfile = yield* LockfileWriter;
    const action = determineRecoveryAction(entry);
    yield* report.warn(`Previous incomplete operation detected. Recovering (${action})...`);
    const before = entry.lockfileBeforeHash ?? null;
    const rollback = action === "rollback_files" || action === "rollback_full";
    const expected = rollback ? before : entry.lockfileAfterHash;
    const changed = () =>
      new FileSystemError({
        message:
          "Recovery stopped because the lockfile changed. Back it up and review the journal before retrying.",
      });
    const checkLock = (hash: string | null) =>
      Effect.gen(function* () {
        if ((yield* reader.read(cwd)).hash !== hash) return yield* changed();
      });

    // Only commit_files can straddle the lockfile replacement. A retry may
    // also find the original bytes already restored.
    const current = yield* reader.read(cwd);
    let restoreLockfile: Effect.Effect<void, FileSystemError> = Effect.void;
    if (current.hash !== expected) {
      if (action !== "rollback_full" || current.hash !== entry.lockfileAfterHash)
        return yield* changed();
      const hash = current.hash;
      if (entry.lockfileWasAbsent)
        restoreLockfile = Effect.suspend(() => lockfile.removeCreated(cwd, hash, entry.id));
      else {
        const bytes = yield* journal.readLockfileBackup(entry, cwd);
        restoreLockfile = Effect.suspend(() => lockfile.write(cwd, bytes, hash));
      }
    }

    // Recheck the transaction between mutation phases. Individual file
    // operations still guard their own target bytes.
    const checkRevision = () =>
      journal.verify(revision, cwd).pipe(Effect.andThen(checkLock(current.hash)));
    yield* Effect.gen(function* () {
      if (rollback) {
        if (entry.hasExternalFiles)
          yield* report.warn(
            "Review files outside the project manually. Recovery leaves them in place.",
          );
        yield* journal.checkRollback(revision, cwd);
        yield* checkLock(current.hash);
        if (entry.backups.length) {
          yield* journal.restore(entry, cwd);
          if (entry.plannedFiles.length) yield* checkRevision();
        }
        for (const file of entry.plannedFiles)
          yield* fs.removeProjectFile(cwd, file, entry.plannedHashes[file], {
            journalId: entry.id,
          });
        if (current.hash !== expected) {
          yield* checkRevision();
          yield* restoreLockfile;
        }
      } else if (action === "warn_deps_incomplete") {
        yield* report.warn(
          "Component files and lockfile were saved. Dependency installation may be incomplete. Check your package manager before retrying.",
        );
      }
      yield* checkLock(expected);
      yield* journal.clear(cwd, revision);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new FileSystemError({
            message: `Recovery failed: ${cause.message.replace(/\.$/, "")}. Check the journal before retrying.`,
            cause,
          }),
      ),
    );
    yield* report.success("Recovery completed.");
  });
