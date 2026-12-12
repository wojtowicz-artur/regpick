import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { type InstallError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import {
  LOCKFILE_NAME,
  JOURNAL_NAME,
  type JournalEntry,
  type RegpickLockfile,
} from "@/domain/models/state.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { VFSPort, type VFSOutput } from "@/execution/vfs/port.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";

type Commit = {
  command: JournalEntry["command"];
  cwd: string;
  output: VFSOutput;
  previous: RegpickLockfile;
  next: RegpickLockfile;
  installDependencies?: Effect.Effect<void, InstallError>;
};

export const commitChanges = ({
  command,
  cwd,
  output,
  previous,
  next,
  installDependencies,
}: Commit) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const lockfile = yield* LockfilePort;
    const vfs = yield* VFSPort;
    const fs = yield* FileSystemPort;
    const targets = output.mutations.map((file) => path.resolve(cwd, file.id));
    if ([LOCKFILE_NAME, JOURNAL_NAME].some((name) => targets.includes(path.resolve(cwd, name)))) {
      return yield* new ValidationError({
        message: "Cannot install files over regpick state files.",
      });
    }
    if (new Set(targets).size !== targets.length) {
      return yield* new ValidationError({
        message:
          "Multiple registry files target the same path. Check resolve.targets and file targets.",
      });
    }
    const id = randomUUID();
    // Recovery can delete new files, but must never delete a pre-existing user file.
    const plannedHashes: Record<string, string> = {};
    for (const [index, target] of targets.entries()) {
      if (!(yield* fs.pathExists(target)))
        plannedHashes[target] = computeHash(output.mutations[index].content);
    }
    // No disk mutations until the journal is durable. A failed operation leaves it for recovery.
    yield* journal.write(
      {
        id,
        command,
        status: "pending",
        currentStep: "write_journal",
        lastCompletedStep: "transform_files",
        plannedFiles: Object.keys(plannedHashes),
        plannedHashes,
        installDependencies: Boolean(installDependencies),
        lockfileBackup: previous,
        lockfilePath: path.join(cwd, LOCKFILE_NAME),
      },
      cwd,
    );
    yield* vfs.flush(output, cwd);
    yield* journal.updateStep(id, "commit_files", cwd);
    yield* lockfile.write(cwd, next);
    yield* journal.updateStep(id, "commit_lockfile", cwd);
    if (installDependencies) {
      yield* installDependencies;
      yield* journal.updateStep(id, "reconcile_deps", cwd);
    }
    yield* journal.clear(cwd);
  });
