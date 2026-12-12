import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ChangeSet } from "@/domain/changeSet.js";
import { ValidationError, type InstallError } from "@/core/errors.js";
import { LOCKFILE_NAME, type JournalEntry } from "@/domain/models/state.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileWriter } from "@/execution/fileWriter.js";
import { inspectInstallTargets } from "./targets.js";

type Commit = {
  command: JournalEntry["command"];
  plan: ChangeSet;
  installDependencies?: Effect.Effect<void, InstallError>;
};

export const commitChanges = ({
  command,
  plan: { cwd, mutations, previous, next, changes },
  installDependencies,
}: Commit) =>
  Effect.gen(function* () {
    const journal = yield* JournalPort;
    const lockfile = yield* LockfilePort;
    const writer = yield* FileWriter;
    if (!isDeepStrictEqual(previous, yield* lockfile.read(cwd)))
      return yield* new ValidationError({
        message: "Project lockfile changed while planning. Retry the command.",
      });
    const all = changes.flatMap((change) => change.files);
    const { backups, snapshots, checked, plannedHashes, hasExternalFiles } =
      yield* inspectInstallTargets(
        cwd,
        all.map((file) => file.id),
        mutations,
      );
    for (const file of all) {
      if (!isDeepStrictEqual(file.before, snapshots.get(file.id)))
        return yield* new ValidationError({
          message: `Target changed while planning: ${file.path}. Retry the command.`,
        });
    }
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
        backups,
        hasExternalFiles,
        installDependencies: Boolean(installDependencies),
        lockfileBackup: previous,
        lockfilePath: path.join(cwd, LOCKFILE_NAME),
      },
      cwd,
    );
    yield* writer.write(checked);
    yield* journal.updateStep(id, "commit_files", cwd);
    yield* lockfile.write(cwd, next);
    yield* journal.updateStep(id, "commit_lockfile", cwd);
    if (installDependencies) {
      yield* installDependencies;
      yield* journal.updateStep(id, "reconcile_deps", cwd);
    }
    yield* journal.clear(cwd);
  });
