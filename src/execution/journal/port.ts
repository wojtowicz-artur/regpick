import type { FileSystemError } from "@/core/errors.js";
import type { JournalEntry, WorkflowStep } from "@/domain/models/state.js";
import { Context, Effect } from "effect";

export class JournalPort extends Context.Service<
  JournalPort,
  {
    write(entry: JournalEntry, cwd: string): Effect.Effect<void, FileSystemError>;
    readLockfileBackup(
      entry: JournalEntry,
      cwd: string,
    ): Effect.Effect<Uint8Array, FileSystemError>;
    restore(entry: JournalEntry, cwd: string): Effect.Effect<void, FileSystemError>;
    updateStep(
      journalId: string,
      completedStep: WorkflowStep,
      cwd: string,
    ): Effect.Effect<void, FileSystemError>;
    clear(cwd: string, journalId: string): Effect.Effect<void, FileSystemError>;
    read(cwd: string): Effect.Effect<JournalEntry | null, FileSystemError>;
  }
>()("JournalPort") {}
