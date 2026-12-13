import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ChangeSet } from "@/domain/changeSet.js";
import { ValidationError, type FileSystemError, type InstallError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import {
  LOCKFILE_NAME,
  type FileBackup,
  type JournalEntry,
  type RegpickLockfile,
} from "@/domain/models/state.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileWriter } from "@/execution/fileWriter.js";
import { serializeState } from "@/execution/stateFile.js";
import { stylesheetWrites, type StylesheetPlan } from "./stylesheets.js";
import { inspectInstallTargets } from "./targets.js";

type ProjectChange = {
  command: JournalEntry["command"];
  cwd: string;
  previous: RegpickLockfile;
  next: RegpickLockfile;
  backups: FileBackup[];
  plannedHashes: Record<string, string>;
  hasExternalFiles: boolean;
  mutateFiles: (journalId: string) => Effect.Effect<void, FileSystemError>;
  installDependencies?: Effect.Effect<void, InstallError>;
};

export const commitProjectChange = ({
  command,
  cwd,
  previous,
  next,
  backups,
  plannedHashes,
  hasExternalFiles,
  mutateFiles,
  installDependencies,
}: ProjectChange) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const lockfile = yield* LockfilePort;
    const before = yield* lockfile.read(cwd);
    if (!isDeepStrictEqual(previous, before.value))
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry the command.",
      });
    const id = randomUUID();
    // No disk mutations until the journal is durable. A failed operation leaves it for recovery.
    yield* journal.write(
      {
        id,
        command,
        status: "pending",
        currentStep: "write_journal",
        lastCompletedStep: command === "remove" ? "write_journal" : "transform_files",
        plannedFiles: Object.keys(plannedHashes),
        plannedHashes,
        backups,
        hasExternalFiles,
        installDependencies: Boolean(installDependencies),
        lockfileBackup: previous,
        lockfileWasAbsent: before.hash === null,
        lockfileAfterHash: computeHash(serializeState(next)),
        lockfilePath: path.join(cwd, LOCKFILE_NAME),
      },
      cwd,
    );
    yield* mutateFiles(id);
    if (before.hash !== (yield* lockfile.read(cwd)).hash)
      return yield* new ValidationError({
        message: "Project lockfile changed while writing. Review the change before retrying.",
      });
    yield* journal.updateStep(id, "commit_files", cwd);
    yield* lockfile.write(cwd, next, before.hash, id);
    yield* journal.updateStep(id, "commit_lockfile", cwd);
    if (installDependencies) {
      yield* installDependencies;
      yield* journal.updateStep(id, "reconcile_deps", cwd);
    }
    yield* journal.clear(cwd, id);
  });

export const commitChanges = ({
  command,
  plan: { cwd, mutations, previous, next, changes },
  sheets,
  installDependencies,
}: {
  command: "add" | "update";
  plan: ChangeSet;
  sheets: readonly StylesheetPlan[];
  installDependencies?: Effect.Effect<void, InstallError>;
}) =>
  Effect.gen(function* () {
    const writer = yield* FileWriter;
    const all = [...changes.flatMap((change) => change.files), ...sheets];
    const { backups, snapshots, checked, plannedHashes, hasExternalFiles } =
      yield* inspectInstallTargets(
        cwd,
        all.map((file) => file.id),
        [...mutations.values(), ...stylesheetWrites(sheets)],
      );
    for (const file of all) {
      if (!isDeepStrictEqual(file.before, snapshots.get(file.id)))
        return yield* new ValidationError({
          message: `Target changed while planning: ${file.path}. Retry the command.`,
        });
    }
    yield* commitProjectChange({
      command,
      cwd,
      previous,
      next,
      backups,
      plannedHashes,
      hasExternalFiles,
      mutateFiles: (id) => writer.write(checked, id),
      installDependencies,
    });
  });
