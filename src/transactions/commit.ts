import { LockfileReader } from "@/execution/lockfile/reader.js";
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
import { LOCKFILE_NAME, type FileBackup, type ProjectState } from "@/domain/models/state.js";
import { type JournalEntry } from "@/execution/journal/schema.js";
import { JournalPort } from "@/execution/journal/port.js";
import { lockfileBytes, LockfileWriter } from "@/execution/lockfile/service.js";
import { FileWriter } from "@/execution/fileWriter.js";
import { inspectTargets } from "@/execution/fs/targets.js";

type ProjectChange = {
  command: JournalEntry["command"];
  cwd: string;
  lockHash: string | null;
  next: ProjectState;
  backups: FileBackup[];
  plannedHashes: Record<string, string>;
  hasExternalFiles: boolean;
  mutateFiles: (journalId: string) => Effect.Effect<void, FileSystemError>;
  installDependencies?: Effect.Effect<void, InstallError>;
};

const commitProjectChange = ({
  command,
  cwd,
  lockHash,
  next,
  backups,
  plannedHashes,
  hasExternalFiles,
  mutateFiles,
  installDependencies,
}: ProjectChange) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const reader = yield* LockfileReader;
    const lockfile = yield* LockfileWriter;
    const before = yield* reader.read(cwd);
    if (lockHash !== before.hash)
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry the command.",
      });
    if (before.hash === null && command !== "add")
      return yield* new ValidationError({ message: "Expected an existing project lockfile." });
    const bytes = yield* lockfileBytes(next);
    const afterHash = computeHash(bytes);
    const checkLock = (expected: string | null) =>
      Effect.gen(function* () {
        if (expected !== (yield* reader.read(cwd)).hash)
          return yield* new ValidationError({
            message: "Project lockfile changed while writing. Review the change before retrying.",
          });
      });
    const id = randomUUID();
    // No disk mutations until the journal is durable. A failed operation leaves it for recovery.
    let revision = yield* journal.write(
      {
        id,
        status: "pending",
        currentStep: "transaction",
        lastCompletedStep: "write_journal",
        plannedFiles: Object.keys(plannedHashes),
        plannedHashes,
        backups,
        hasExternalFiles,
        installDependencies: Boolean(installDependencies),
        ...(before.hash === null
          ? { command: "add" as const, lockfileWasAbsent: true as const }
          : {
              command,
              lockfileWasAbsent: false as const,
              lockfileBackup: before.value,
              lockfileBeforeHash: before.hash,
            }),
        lockfileAfterHash: afterHash,
        lockfilePath: path.join(cwd, LOCKFILE_NAME),
      },
      cwd,
    );
    yield* mutateFiles(id);
    yield* checkLock(before.hash);
    revision = yield* journal.updateStep(revision, "commit_files", cwd);
    yield* lockfile.write(cwd, bytes, before.hash, id);
    revision = yield* journal.updateStep(revision, "commit_lockfile", cwd);
    // An editor or package manager can replace the lockfile after publication.
    // Keep recovery evidence if the published state is no longer present.
    yield* checkLock(afterHash);
    if (installDependencies) {
      yield* installDependencies;
      revision = yield* journal.updateStep(revision, "reconcile_deps", cwd);
      yield* checkLock(afterHash);
    }
    yield* journal.clear(cwd, revision);
  });

type Commit = Pick<ProjectChange, "cwd" | "lockHash" | "next"> &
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
    const { command, cwd, lockHash, next, executionPlan } = input;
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
      lockHash,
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
