import { Effect } from "effect";
import type { AppError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import { commandOutcome, type CliResult } from "@/interfaces/cli/outcome.js";
import {
  trackingForProject,
  removalForProject,
  readProject,
  conflictsForProject,
  type ReadIntent,
} from "@/project/read.js";
import { createProjectCache } from "@/execution/cache.js";
import type { ProjectServices } from "@/execution/projectLayer.js";
import { presentCommand } from "@/interfaces/cli/output.js";
import { showExtraBases } from "@/interfaces/cli/checks.js";
import { showNoChanges } from "@/interfaces/cli/preview.js";
import { InitConfigLive } from "@/configuration/init.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { registryLayer } from "./registryLayer.js";
import { settings } from "@/interfaces/cli/settings.js";
import { planCliAdd } from "@/interfaces/cli/add.js";
import { manageCache } from "@/interfaces/cli/cache.js";
import { reviewInstallation, reportInstallation } from "@/interfaces/cli/install.js";
import { checkedScope } from "@/workflows/preview.js";
import { initWorkflow } from "@/interfaces/cli/init.js";
import { pack } from "@/interfaces/cli/pack.js";
import { confirmRemoval, showRemovalPlan } from "@/interfaces/cli/remove.js";
import { confirmTracking, showTrackingPlan } from "@/interfaces/cli/track.js";
import { planCliUpdate } from "@/interfaces/cli/update.js";
import { applyOperation, saveOriginals } from "@/application/apply.js";
import {
  runWriteCommand,
  applyCommandInstallation,
  type WriteIntent,
} from "@/application/command.js";

const readCommand = (intent: ReadIntent, signal?: AbortSignal) =>
  Effect.flatMap(PromptPort, (prompt) =>
    readProject(intent, signal, {
      chooseSource:
        prompt.interactive && !intent.flags.json
          ? () => prompt.text({ message: "Enter registry URL to list components from:" })
          : undefined,
      chooseItems:
        intent.command === "add" ? (items) => prompt.selectItems(items, intent) : undefined,
      reportBases: intent.flags.json ? undefined : showExtraBases(prompt),
    }),
  );

function writeCommand<R>(intent: WriteIntent, program: Effect.Effect<void, AppError, R>) {
  return Effect.flatMap(PromptPort, (report) => runWriteCommand(intent, report, program));
}

export function commandProgram(
  intent: CommandIntent,
  signal?: AbortSignal,
): Effect.Effect<CliResult, AppError, ProjectServices | PromptPort> {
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
      return conflictsForProject(intent.flags, intent.request, signal).pipe(
        Effect.map(
          ({ total, counts, conflicts, unverifiedPackages }) =>
            ({
              command: "conflicts",
              operation: intent.request.kind,
              status: "reviewed",
              total,
              counts,
              conflicts,
              unverifiedPackages,
            }) as const,
        ),
      );
    }
    case "cache":
      return manageCache(intent, createProjectCache(cwd));
    case "status":
    case "doctor":
    case "list":
    case "validate":
      return readCommand(intent, signal);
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
      return writeCommand(intent, pack(intent));
    case "track": {
      if (intent.flags.dryRun) return readCommand(intent, signal);
      return writeCommand(
        intent,
        Effect.gen(function* () {
          const pending = yield* trackingForProject(intent, signal);
          yield* showTrackingPlan(pending.result);
          const success = yield* confirmTracking(intent, pending);
          if (!success) return;
          yield* applyOperation({ kind: "track", pending });
          yield* success();
        }),
      );
    }
    case "remove": {
      if (intent.flags.dryRun) return readCommand(intent, signal);
      return writeCommand(
        intent,
        Effect.gen(function* () {
          const pending = yield* removalForProject(intent);
          yield* showRemovalPlan(pending.inspection.result);
          const success = yield* confirmRemoval(intent, pending);
          yield* applyOperation({ kind: "remove", pending });
          yield* success();
        }),
      );
    }
    case "add":
    case "update": {
      if (intent.flags.dryRun) return readCommand(intent, signal);
      const registry = registryLayer(intent.flags, signal);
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
  return commandProgram(intent, signal).pipe(
    Effect.flatMap((result) => {
      const outcome = commandOutcome(intent, result);
      if (result && (result.command === "completion" || result.command === "review"))
        return Effect.succeed(outcome.code);
      return presentCommand(intent, result, outcome).pipe(Effect.as(outcome.code));
    }),
  );
}
