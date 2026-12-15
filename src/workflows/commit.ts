import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  deletionBackups,
  type InstallationExecution,
  type RemovalExecution,
} from "@/engine/executionPlan.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import type { ExecPort } from "@/execution/exec/port.js";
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
import { inspectTargets } from "./targets.js";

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

const commitProjectChange = ({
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
        lockfileBeforeHash: before.hash ?? undefined,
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

type Commit = Pick<ProjectChange, "cwd" | "previous" | "next"> &
  (
    | {
        command: "add" | "update";
        executionPlan: InstallationExecution;
        installPackages?: (typeof ExecPort.Service)["installPackages"];
        allowOutside: boolean;
      }
    | { command: "remove"; executionPlan: RemovalExecution }
  );

// A write and a check both guard the approved snapshot. Only an explicit
// deletion from a removal plan can add a null after-hash to the journal.
export const commitChanges = (input: Commit) =>
  Effect.gen(function* () {
    const { command, cwd, previous, next, executionPlan } = input;
    const fs = yield* FileSystemPort;
    const writer = yield* FileWriter;
    const { targets } = executionPlan;
    const deletions = executionPlan.kind === "removal" ? executionPlan.deletions : [];
    const { backups, snapshots, checked, plannedHashes, hasExternalFiles } = yield* inspectTargets(
      cwd,
      targets.map((op) => op.id),
      Effect.succeed(input.command !== "remove" && input.allowOutside),
      targets.filter((op) => op.kind === "write"),
    );
    for (const target of targets) {
      if (!isDeepStrictEqual(target.before, snapshots.get(target.id)))
        return yield* new ValidationError({
          message:
            command === "remove"
              ? `Document changed while planning: ${target.path}. Retry remove.`
              : `Target changed while planning: ${target.path}. Retry the command.`,
        });
    }
    const deleted = executionPlan.kind === "removal" ? deletionBackups(executionPlan) : [];
    const install = input.command === "remove" ? undefined : input.installPackages;
    const packages = executionPlan.kind === "installation" ? executionPlan.packages : undefined;
    const installDependencies =
      install && packages?.kind === "install"
        ? Effect.suspend(() => install(cwd, packages.commands))
        : undefined;
    yield* commitProjectChange({
      command,
      cwd,
      previous,
      next,
      backups: [...deleted, ...backups],
      plannedHashes,
      hasExternalFiles,
      mutateFiles: (id) =>
        Effect.andThen(
          writer.write(checked, id),
          Effect.forEach(
            deletions,
            (op) => fs.removeProjectFile(cwd, op.path, op.before, { expectedPath: op.resolved }),
            { discard: true },
          ),
        ),
      installDependencies,
    });
  });
