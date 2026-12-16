import { Effect } from "effect";
import type { ConfigTag } from "@/configuration/port.js";
import { ValidationError } from "@/core/errors.js";
import type { ComponentChange } from "@/domain/changeSet.js";
import type { InstallationExecution } from "@/engine/executionPlan.js";
import { ExecPort } from "@/execution/exec/port.js";
import { ExecService } from "@/execution/exec/service.js";
import { FileWriter, createFileWriter } from "@/execution/fileWriter.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import type { Removal } from "@/project/remove.js";
import type { TrackingPlan } from "@/project/track.js";
import { assertNoPendingOperation, WriteSession } from "@/transactions/session.js";
import type { Installation } from "@/workflows/changes.js";
import { saveBases } from "@/writer/bases.js";
import { writeInstallation } from "@/writer/installation.js";
import { writeRemoval } from "@/writer/remove.js";
import { writeTracking } from "@/writer/track.js";

type ApprovedOperation =
  | { kind: "track"; pending: TrackingPlan }
  | { kind: "remove"; pending: Removal }
  | {
      kind: "add" | "update";
      config: typeof ConfigTag.Service;
      pending: Installation & { executionPlan: InstallationExecution };
      saveBase: boolean;
      packages: "allow" | "skip" | "deny";
    };

// Only internal plans rebuilt under the lock reach the writers. A declined
// optional CLI install differs from refusing a required package command.
export const applyOperation = (operation: ApprovedOperation) =>
  Effect.gen(function* () {
    const { cwd } = yield* WriteSession;
    if (operation.kind === "track") return yield* writeTracking(cwd, operation.pending);
    // Review may involve user interaction or executable plugins. Check again
    // before saving any originals. Tracking rechecks after reading its targets.
    yield* assertNoPendingOperation(cwd);
    const writer = createFileWriter(yield* FileSystemPort);
    if (operation.kind === "remove")
      return yield* writeRemoval(cwd, operation.pending).pipe(
        Effect.provideService(FileWriter, writer),
      );
    if (operation.pending.plan.cwd !== cwd)
      return yield* new ValidationError({ message: "The plan belongs to a different project." });
    if (
      operation.pending.executionPlan.packages.kind === "install" &&
      operation.packages === "deny"
    )
      return yield* new ValidationError({
        message: "Package installation was not approved. Nothing was applied.",
      });
    yield* writeInstallation(operation.kind, operation.pending, {
      saveBase: operation.saveBase,
      approvePackages: operation.packages === "allow",
      allowOutside: operation.config.install.allowOutsideProject,
    }).pipe(
      Effect.provideService(ExecPort, ExecService),
      Effect.provideService(FileWriter, writer),
    );
  });

export const saveOriginals = (changes: readonly ComponentChange[]) =>
  Effect.flatMap(WriteSession, ({ cwd }) =>
    Effect.andThen(assertNoPendingOperation(cwd), saveBases(cwd, changes)),
  );

// Optional caching happens only after a successful installation. Required
// portable and explicit originals are saved by the writer before commit.
export const cachePrivateOriginals = (pending: Installation) =>
  saveOriginals(
    pending.plan.changes
      .filter((change) => !change.record.portableBases)
      .map((change) => ({
        ...change,
        files: change.files.filter((file) => pending.plan.mutations.has(file)),
      })),
  );
