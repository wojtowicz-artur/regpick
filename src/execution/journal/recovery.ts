import { Effect } from "effect";
import type { JournalEntry } from "@/execution/journal/schema.js";

type RecoveryAction =
  | "rollback_files"
  | "rollback_full"
  | "warn_deps_incomplete"
  | "cleanup_journal";

export function determineRecoveryAction(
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

export interface RecoveryPorts {
  checkRollback: () => Effect.Effect<void, Error>;
  restoreFiles: () => Effect.Effect<void, Error>;
  removeFile: (path: string) => Effect.Effect<void, Error>;
  restoreLockfile: () => Effect.Effect<void, Error>;
  deleteJournalEntry: () => Effect.Effect<void, Error>;
  warn: (msg: string) => Effect.Effect<void, Error>;
}

export function executeRecovery(entry: JournalEntry, ports: RecoveryPorts) {
  return Effect.gen(function* () {
    const action = determineRecoveryAction(entry);
    if (action === "rollback_files" || action === "rollback_full") {
      if (entry.hasExternalFiles) {
        yield* ports.warn(
          "Review files outside the project manually. Recovery leaves them in place.",
        );
      }
      yield* ports.checkRollback();
      if (entry.backups.length) yield* ports.restoreFiles();
      for (const file of entry.plannedFiles) yield* ports.removeFile(file);
    }
    if (action === "rollback_full") {
      yield* ports.restoreLockfile();
    }
    if (action === "warn_deps_incomplete") {
      yield* ports.warn(
        "Component files and lockfile were saved. Dependency installation may be incomplete. Check your package manager before retrying.",
      );
    }
    // Leave the journal available for retry if any recovery step fails.
    yield* ports.deleteJournalEntry();
  });
}
