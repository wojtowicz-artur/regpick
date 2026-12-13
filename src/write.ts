import path from "node:path";
import { Effect, Schema as S } from "effect";
import { ValidationError } from "@/core/errors.js";
import { JOURNAL_NAME } from "@/domain/models/state.js";
import { ExecPort } from "@/execution/exec/port.js";
import { ExecService } from "@/execution/exec/service.js";
import { createFileWriter, FileWriter } from "@/execution/fileWriter.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { JournalPort } from "@/execution/journal/port.js";
import { JournalService } from "@/execution/journal/service.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { withProjectLock } from "@/execution/projectLock.js";
import { failureResult } from "@/interfaces/result.js";
import { planOperation } from "@/project/operations.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { writeTracking } from "@/writer/track.js";
import { writeRemoval } from "@/writer/remove.js";
import { projectOptions } from "./projectOptions.js";
import type { RegpickOptions } from "./sdk/client.js";
import type { Writer } from "./sdk/project.js";
import { runProject } from "./project/runtime.js";
import { decode, reference } from "./project/contract.js";
import { writeInstallation } from "@/writer/installation.js";
export type { ProjectReceipt, UpdateReceipt, WriteConsent, Writer } from "./sdk/project.js";

const consentSchema = S.Struct({
  project: S.Literal(true),
  packages: S.Literals(["allow", "deny"]),
});

export function openWriter(options: RegpickOptions = {}): Writer {
  const context = projectOptions(options);
  const { cwd } = context;
  return {
    apply: (referenceInput, consentInput) =>
      runProject(context, () => {
        const ref = decode(reference, structuredClone(referenceInput));
        const consent = decode(consentSchema, structuredClone(consentInput));
        return withProjectLock(
          cwd,
          Effect.gen(function* () {
            const fs = yield* FileSystemPort;
            if (yield* fs.pathExists(path.join(cwd, JOURNAL_NAME)))
              return { status: "recovery_required" } as const;
            const result = yield* planOperation(context, ref.request, ref.answers);
            if (result.status !== "ready" || result.planId !== ref.planId)
              return { status: "stale" } as const;
            if (result.kind === "track" || result.kind === "remove") {
              if (result.kind === "track") yield* writeTracking(cwd, result.pending);
              else
                yield* writeRemoval(cwd, result.pending).pipe(
                  Effect.provideService(JournalPort, JournalService),
                );
              return { status: "applied", planId: ref.planId, packages: "none" } as const;
            }
            const { execution } = result;
            if (execution.kind === "install" && consent.packages !== "allow")
              return yield* new ValidationError({
                message: "Package installation was not approved. Nothing was applied.",
              });
            const receipt = yield* writeInstallation(
              result.kind,
              result.pending,
              result.saveBase,
              consent.packages === "allow",
            ).pipe(
              Effect.provideService(ConfigTag, result.config),
              Effect.provideService(ExecPort, ExecService),
              Effect.provideService(FileWriter, createFileWriter(fs)),
              Effect.provideService(JournalPort, JournalService),
              Effect.catchTag("InstallError", (error) => Effect.succeed(failureResult(error))),
            );
            if (receipt)
              return {
                status: "packages_failed",
                planId: ref.planId,
                error: receipt.error,
              } as const;
            return {
              status: "applied",
              planId: ref.planId,
              packages:
                execution.kind === "install"
                  ? "installed"
                  : execution.kind === "offline"
                    ? "deferred"
                    : "none",
            } as const;
          }).pipe(Effect.provideService(LockfilePort, LockfileService)),
        );
      }),
  };
}
