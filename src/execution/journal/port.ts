import type { FileSystemError } from "@/core/errors.js";
import type { JournalEntry, TransactionStep } from "@/domain/models/state.js";
import { Context, Effect } from "effect";

// Only recovery consumes the broader historical JournalEntry contract.
export type NewTransaction = JournalEntry & {
  currentStep: "transaction";
  lastCompletedStep: "write_journal";
  plannedHashes: Readonly<Record<string, string>>;
  backups: NonNullable<JournalEntry["backups"]>;
  hasExternalFiles: boolean;
  installDependencies: boolean;
  lockfileAfterHash: string;
} & (
    | {
        command: "add";
        lockfileWasAbsent: true;
        lockfileBackup?: never;
        lockfileBeforeHash?: never;
      }
    | {
        lockfileWasAbsent: false;
        lockfileBackup: NonNullable<JournalEntry["lockfileBackup"]>;
        lockfileBeforeHash: string;
      }
  );

export class JournalPort extends Context.Service<
  JournalPort,
  {
    write(entry: NewTransaction, cwd: string): Effect.Effect<void, FileSystemError>;
    readLockfileBackup(
      entry: JournalEntry,
      cwd: string,
    ): Effect.Effect<Uint8Array, FileSystemError>;
    restore(entry: JournalEntry, cwd: string): Effect.Effect<void, FileSystemError>;
    updateStep(
      journalId: string,
      completedStep: TransactionStep,
      cwd: string,
    ): Effect.Effect<void, FileSystemError>;
    clear(cwd: string, journalId: string): Effect.Effect<void, FileSystemError>;
    read(cwd: string): Effect.Effect<JournalEntry | null, FileSystemError>;
  }
>()("JournalPort") {}
