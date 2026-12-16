import { projectMutation } from "@/execution/mutation.js";
import { Effect } from "effect";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME } from "@/domain/models/state.js";
import { JournalSchema } from "@/execution/journal/schema.js";
import { checkedBytes, readState, writeState } from "../stateFile.js";
import { discardLinkedTemp } from "../fs/files.js";
import {
  checkRollback,
  readLockfileBackup,
  saveBackups,
  discardBackups,
  restoreBackups,
} from "./backups.js";
import { JournalPort, type JournalRevision } from "./port.js";

const journalPath = (cwd: string) => path.join(cwd, JOURNAL_NAME);
const snapshot = (cwd: string) =>
  readState(
    journalPath(cwd),
    JournalSchema,
    "Preserve the journal and backups. Check permissions and recover with the Regpick version that started the operation.",
    (raw) =>
      raw && typeof raw === "object" && "currentStep" in raw && raw.currentStep !== "transaction"
        ? "Unsupported recovery journal. Preserve the journal and backups and recover with the Regpick version that started the operation."
        : undefined,
  );
const read = (cwd: string) =>
  Effect.map(snapshot(cwd), ({ value: entry, hash }) =>
    entry ? { entry, revision: { id: entry.id, hash } } : null,
  );

// The operation ID is stable across steps. Bind transitions and cleanup to
// the exact bytes that the current command read or successfully published.
const current = (cwd: string, revision: JournalRevision) =>
  Effect.gen(function* () {
    const { value: entry, hash } = yield* snapshot(cwd);
    if (entry?.id !== revision.id)
      return yield* new FileSystemError({ message: `Journal ID mismatch in ${journalPath(cwd)}` });
    if (hash !== revision.hash)
      return yield* new FileSystemError({
        message:
          "Journal changed during the operation. Preserve the journal and backups for review.",
      });
    return entry;
  });

// Validate the serialized representation before publishing any recovery marker.
const journalBytes = checkedBytes(JournalSchema, "Invalid recovery journal. No step recorded.");
const publish = (cwd: string, entry: typeof JournalSchema.Type, hash: string | null) =>
  journalBytes(entry).pipe(
    Effect.flatMap((bytes) =>
      writeState(journalPath(cwd), bytes, hash, hash === null ? entry.id : undefined).pipe(
        Effect.as({ id: entry.id, hash: computeHash(bytes) }),
      ),
    ),
  );

export const JournalService = JournalPort.of({
  read,
  write: (entry, cwd) =>
    publish(cwd, entry, null).pipe(
      Effect.tap(
        projectMutation({
          try: () => saveBackups(cwd, entry),
          catch: (cause) =>
            new FileSystemError({ message: "Failed to back up project files", cause }),
        }),
      ),
      Effect.tap((revision) => current(cwd, revision)),
    ),
  verify: (revision, cwd) => Effect.asVoid(current(cwd, revision)),
  checkRollback: (revision, cwd) =>
    Effect.gen(function* () {
      const entry = yield* current(cwd, revision);
      yield* Effect.tryPromise({
        try: () => checkRollback(cwd, entry),
        catch: (cause) => new FileSystemError({ message: String(cause), cause }),
      });
      yield* current(cwd, revision);
    }),
  readLockfileBackup: (entry, cwd) =>
    Effect.tryPromise({
      try: () => readLockfileBackup(cwd, entry),
      catch: (cause) =>
        new FileSystemError({
          message: `Cannot verify lockfile backup: ${String(cause)}. Check the journal before retrying.`,
          cause,
        }),
    }),
  restore: (entry, cwd) =>
    projectMutation({
      try: () => restoreBackups(cwd, entry),
      catch: (cause) =>
        new FileSystemError({ message: `Failed to restore backups: ${String(cause)}`, cause }),
    }),
  updateStep: (revision, completedStep, cwd) =>
    Effect.gen(function* () {
      const entry = yield* current(cwd, revision);
      const expected = {
        write_journal: "commit_files",
        commit_files: "commit_lockfile",
        commit_lockfile: "reconcile_deps",
      } as const;
      const step = entry.lastCompletedStep;
      if (step === "reconcile_deps" || expected[step] !== completedStep)
        return yield* new FileSystemError({ message: "Invalid journal transition." });
      return yield* publish(cwd, { ...entry, lastCompletedStep: completedStep }, revision.hash);
    }),
  clear: (cwd, revision) =>
    Effect.gen(function* () {
      const entry = yield* current(cwd, revision);
      yield* projectMutation({
        try: async () => {
          await discardBackups(cwd, entry);
          await discardLinkedTemp(journalPath(cwd), entry.id);
          if (computeHash(await readFile(journalPath(cwd))) !== revision.hash)
            throw new Error("Journal changed during cleanup.");
          await rm(journalPath(cwd), { force: true });
        },
        catch: (cause) => new FileSystemError({ message: String(cause), cause }),
      });
    }).pipe(
      Effect.mapError(
        (cause) => new FileSystemError({ message: `Failed to clear ${journalPath(cwd)}`, cause }),
      ),
    ),
});
