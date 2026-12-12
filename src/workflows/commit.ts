import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { InstallError } from "@/core/errors.js";
import { LOCKFILE_NAME, type JournalEntry, type RegpickLockfile } from "@/domain/models/state.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { VFSPort, type VFSOutput } from "@/execution/vfs/port.js";
import { inspectTargets } from "./targets.js";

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
    const { checked, plannedHashes, hasExternalFiles } = yield* inspectTargets(cwd, output);
    const id = randomUUID();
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
        hasExternalFiles,
        installDependencies: Boolean(installDependencies),
        lockfileBackup: previous,
        lockfilePath: path.join(cwd, LOCKFILE_NAME),
      },
      cwd,
    );
    yield* vfs.flush(checked, cwd);
    yield* journal.updateStep(id, "commit_files", cwd);
    yield* lockfile.write(cwd, next);
    yield* journal.updateStep(id, "commit_lockfile", cwd);
    if (installDependencies) {
      yield* installDependencies;
      yield* journal.updateStep(id, "reconcile_deps", cwd);
    }
    yield* journal.clear(cwd);
  });
