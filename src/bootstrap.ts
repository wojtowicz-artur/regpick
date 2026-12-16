import { Effect, Layer } from "effect";
import type { AppError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import { commandOutcome, type CliResult } from "@/interfaces/cli/outcome.js";
import {
  trackingForProject,
  removalForProject,
  inspectForProject,
  validateForProject,
} from "@/project/read.js";
import { createProjectCache } from "@/execution/cache.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import {
  presentCommand,
  showNoChanges,
  showExtraBases,
  showRemovalPlan,
  showTrackingPlan,
} from "@/interfaces/cli/output.js";
import { InitConfigLive } from "@/configuration/init.js";
import { createClackPromptLive } from "@/interfaces/prompt/clack.js";
import { nonInteractive } from "@/interfaces/prompt/nonInteractive.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { registryLayer } from "./registryLayer.js";
import { settings } from "@/interfaces/cli/settings.js";
import { planCliAdd } from "@/interfaces/cli/add.js";
import { manageCache } from "@/workflows/cache.js";
import { reviewInstallation, reportInstallation } from "@/interfaces/cli/install.js";
import { checkedScope, previewInstallation } from "@/workflows/preview.js";
import { initWorkflow } from "@/workflows/init/workflow.js";
import { listWorkflow } from "@/workflows/list/workflow.js";
import { packWorkflow } from "@/workflows/pack/workflow.js";
import { confirmRemoval } from "@/interfaces/cli/remove.js";
import { confirmTracking } from "@/interfaces/cli/track.js";
import { planCliUpdate } from "@/interfaces/cli/update.js";
import { collectConflicts } from "@/project/conflicts.js";
import { installationInput } from "@/project/replay.js";
import { decode, install } from "@/project/contract.js";
import { previewUpdate } from "@/project/update.js";
import { applyOperation, saveOriginals } from "@/application/apply.js";
import {
  runWriteCommand,
  applyCommandInstallation,
  type WriteIntent,
} from "@/application/command.js";

function writeCommand<R>(intent: WriteIntent, program: Effect.Effect<void, AppError, R>) {
  return Effect.flatMap(PromptPort, (report) => runWriteCommand(intent, report, program));
}

export function commandProgram(
  intent: CommandIntent,
  signal?: AbortSignal,
): Effect.Effect<CliResult, AppError, FileSystemPort | PromptPort> {
  const { cwd } = intent.flags;
  switch (intent.command) {
    case "completion":
      return Effect.gen(function* () {
        const { completionScript } = yield* Effect.promise(
          () => import("./interfaces/cli/completion.js"),
        );
        process.stdout.write(completionScript(intent.shell));
        return { command: "completion" } as const;
      });
    case "review":
      return Effect.gen(function* () {
        const { reviewProjects } = yield* Effect.promise(() => import("./reviewProjects.js"));
        return yield* reviewProjects(intent, signal);
      });
    case "conflicts": {
      const request = decode(install, intent.request);
      const input = installationInput({ cwd, offline: !!intent.flags.offline }, request);
      return collectConflicts(request, input).pipe(
        Effect.map(
          ({ total, counts, conflicts, unverifiedPackages }) =>
            ({
              command: "conflicts",
              operation: request.kind,
              status: "reviewed",
              total,
              counts,
              conflicts,
              unverifiedPackages,
            }) as const,
        ),
        Effect.provide(registryLayer(intent.flags, signal)),
        Effect.provideService(LockfilePort, LockfileService),
      );
    }
    case "cache":
      return manageCache(intent, createProjectCache(cwd));
    case "status":
    case "doctor":
      return inspectForProject(intent, signal).pipe(
        Effect.tap(({ inventory }) =>
          intent.flags.json ? Effect.void : Effect.flatMap(inventory, showExtraBases),
        ),
        Effect.map(({ result }) => result),
        Effect.provideService(LockfilePort, LockfileService),
      );
    case "create":
      return Effect.gen(function* () {
        const { createProject } = yield* Effect.promise(() => import("./interfaces/cli/create.js"));
        yield* createProject(intent);
      });
    case "config":
    case "registry":
      if (
        intent.operation === "show" ||
        intent.operation === "list" ||
        intent.operation === "get" ||
        intent.flags.dryRun
      )
        return settings(intent);
      return writeCommand(intent, settings(intent));
    case "init":
      return writeCommand(intent, initWorkflow(intent).pipe(Effect.provide(InitConfigLive)));
    case "pack":
      if (intent.flags.format === "shadcn")
        return writeCommand(
          intent,
          Effect.gen(function* () {
            const { packBuild } = yield* Effect.promise(
              () => import("./interfaces/cli/packBuild.js"),
            );
            yield* packBuild(intent);
          }),
        );
      return writeCommand(intent, packWorkflow(intent));
    case "list":
      return Effect.gen(function* () {
        const prompt = yield* PromptPort;
        const choose =
          prompt.interactive && !intent.flags.json
            ? () => prompt.text({ message: "Enter registry URL to list components from:" })
            : undefined;
        return yield* listWorkflow(intent, choose);
      }).pipe(Effect.provide(registryLayer(intent.flags, signal)));
    case "validate":
      return validateForProject(intent, signal);
    case "track": {
      const planning = trackingForProject(intent, signal);
      if (intent.flags.dryRun)
        return planning.pipe(
          Effect.map(({ result }) => result),
          Effect.provideService(LockfilePort, LockfileService),
        );
      return writeCommand(
        intent,
        Effect.gen(function* () {
          const pending = yield* planning;
          yield* showTrackingPlan(pending.result);
          const success = yield* confirmTracking(intent, pending);
          if (!success) return;
          yield* applyOperation({ kind: "track", pending });
          yield* success();
        }),
      );
    }
    case "remove": {
      const planning = removalForProject(intent);
      if (intent.flags.dryRun)
        return planning.pipe(
          Effect.map(({ inspection }) => inspection.result),
          Effect.provideService(LockfilePort, LockfileService),
        );
      return writeCommand(
        intent,
        Effect.gen(function* () {
          const pending = yield* planning;
          yield* showRemovalPlan(pending.inspection.result);
          const success = yield* confirmRemoval(intent, pending);
          yield* applyOperation({ kind: "remove", pending });
          yield* success();
        }),
      );
    }
    case "add":
    case "update": {
      const registry = registryLayer(intent.flags, signal);
      if (intent.flags.dryRun) {
        const preview =
          intent.command === "update"
            ? previewUpdate(intent.flags)
            : planCliAdd(intent).pipe(
                Effect.flatMap((pending) => previewInstallation("add", intent.flags, pending)),
              );
        return preview.pipe(
          Effect.provide(registry),
          Effect.provideService(LockfilePort, LockfileService),
        );
      }
      const planning = intent.command === "add" ? planCliAdd(intent) : planCliUpdate(intent);
      const install = planning.pipe(
        Effect.flatMap((pending) => {
          if ("reason" in pending) {
            const summary = showNoChanges(pending.reason, checkedScope(pending.bases));
            if (!intent.flags.saveBase || !pending.bases.length) return summary;
            return Effect.gen(function* () {
              const count = yield* saveOriginals(pending.bases);
              yield* (yield* PromptPort).info(`Saved merge bases: ${count}`);
              yield* summary;
            });
          }
          return Effect.gen(function* () {
            const review = yield* reviewInstallation(intent.command, intent.flags, pending);
            const cached = yield* applyCommandInstallation(intent, pending, review);
            yield* reportInstallation(intent.command, intent.flags, pending, review, cached);
          });
        }),
      );
      return writeCommand(intent, install.pipe(Effect.provide(registry)));
    }
  }
}

export function runCommand(intent: CommandIntent, signal: AbortSignal) {
  const prompts =
    "json" in intent.flags && intent.flags.json
      ? Layer.succeed(PromptPort, nonInteractive)
      : createClackPromptLive();
  return commandProgram(intent, signal).pipe(
    Effect.flatMap((result) => {
      const outcome = commandOutcome(intent, result);
      if (result?.command === "completion" || result?.command === "review")
        return Effect.succeed(outcome.code);
      return presentCommand(intent, result, outcome).pipe(Effect.as(outcome.code));
    }),
    Effect.provide(Layer.merge(createNodeFileSystemLive(), prompts)),
  );
}
