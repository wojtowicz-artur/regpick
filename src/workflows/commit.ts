import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { type InstallError, ValidationError } from "@/core/errors.js";
import type { JournalEntry, RegpickLockfile } from "@/domain/models/state.js";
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
    const targets = output.mutations.map((file) => file.id);
    if (new Set(targets).size !== targets.length) {
      return yield* new ValidationError({
        message:
          "Multiple registry files target the same path. Check resolve.targets and file targets.",
      });
    }
    const id = randomUUID();
    // Recovery can delete new files, but must never delete a pre-existing user file.
    const plannedFiles = yield* Effect.filter(targets, (file) =>
      Effect.negate(fs.pathExists(file)),
    );
    // No disk mutations until the journal is durable. A failed operation leaves it for recovery.
    yield* journal.write(
      {
        id,
        command,
        status: "pending",
        currentStep: "write_journal",
        lastCompletedStep: "transform_files",
        plannedFiles,
        lockfileBackup: previous,
        lockfilePath: path.join(cwd, "regpick.lock.json"),
      },
      cwd,
    );
    yield* vfs.flush(output, cwd);
    yield* journal.updateStep(id, "commit_files", cwd);
    yield* lockfile.write(cwd, next);
    yield* journal.updateStep(id, "commit_lockfile", cwd);
    if (installDependencies) yield* installDependencies;
    yield* journal.clear(cwd);
  });
