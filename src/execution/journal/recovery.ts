import { Effect } from "effect";
import type { JournalEntry, RegpickLockfile, WorkflowStep } from "@/domain/models/state.js";

export type RecoveryAction =
  | "rollback_files"
  | "rollback_full"
  | "warn_deps_incomplete"
  | "cleanup_journal";

export function determineRecoveryAction(entry: {
  status: string;
  lastCompletedStep: WorkflowStep;
  command: JournalEntry["command"];
  installDependencies?: boolean;
}): RecoveryAction {
  if (entry.status !== "pending") return "cleanup_journal";
  switch (entry.lastCompletedStep) {
    case "write_journal":
    case "hydrate_files":
    case "transform_files":
      return "rollback_files";
    case "commit_files":
      return "rollback_full";
    case "commit_lockfile":
      // The files and their lock records are already committed together.
      // Older add journals did not record whether dependencies were requested.
      return (entry.installDependencies ?? entry.command === "add")
        ? "warn_deps_incomplete"
        : "cleanup_journal";
    default:
      return "cleanup_journal";
  }
}

export interface RecoveryPorts {
  restoreFiles: () => Effect.Effect<void, Error>;
  removeFile: (path: string) => Effect.Effect<void, Error>;
  restoreLockfile: (lockfile: RegpickLockfile) => Effect.Effect<void, Error>;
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
      if (entry.backups?.length) yield* ports.restoreFiles();
      for (const file of entry.plannedFiles) yield* ports.removeFile(file);
    }
    if (action === "rollback_full" && entry.lockfileBackup) {
      yield* ports.restoreLockfile(entry.lockfileBackup);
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
