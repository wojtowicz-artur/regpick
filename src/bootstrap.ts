import { Effect, Layer, Schema as S } from "effect";
import { ConfigError, type AppError } from "@/core/errors.js";
import type { CommandIntent, RegistryFlags } from "@/domain/models/intent.js";
import type { CommandResult } from "@/domain/models/results.js";
import { installationHistory, type InstallationHistory } from "@/execution/history.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import { JsonConfigSchema } from "@/domain/configModel.js";
import { createProjectCache } from "@/execution/cache.js";
import { ExecPort } from "@/execution/exec/port.js";
import { ExecService } from "@/execution/exec/service.js";
import { FileWriter, createFileWriter } from "@/execution/fileWriter.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { createFetchHttpLive } from "@/execution/http/fetch.js";
import { HttpPort } from "@/execution/http/port.js";
import { JournalPort } from "@/execution/journal/port.js";
import { JournalService } from "@/execution/journal/service.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { withProjectLock } from "@/execution/projectLock.js";
import {
  presentCommand,
  showNoChanges,
  showRemovalPlan,
  showTrackingPlan,
} from "@/interfaces/cli/output.js";
import { InitConfigLive } from "@/interfaces/config/init.js";
import { readConfig } from "@/interfaces/config/loader.js";
import { loadPlugins } from "@/interfaces/config/plugins.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { createClackPromptLive } from "@/interfaces/prompt/clack.js";
import { nonInteractive } from "@/interfaces/prompt/nonInteractive.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import {
  ShadcnRegistryAdapter,
  HttpRegistryAdapter,
  FileRegistryAdapter,
  DirectoryRegistryAdapter,
  createAdapterContext,
} from "@/registry/adapters/index.js";
import { RegistryPort } from "@/registry/port.js";
import { createRegistryService } from "@/registry/service.js";
import { planAdd } from "@/workflows/add/workflow.js";
import { manageCache } from "@/workflows/cache.js";
import { applyInstallation } from "@/workflows/changes.js";
import { checkedScope, previewInstallation } from "@/workflows/preview.js";
import { initWorkflow } from "@/workflows/init/workflow.js";
import { inspectProject } from "@/workflows/inspect.js";
import { listWorkflow } from "@/workflows/list/workflow.js";
import { saveBases } from "@/workflows/merge.js";
import { packWorkflow } from "@/workflows/pack/workflow.js";
import { recoverPending } from "@/workflows/recover.js";
import { applyRemoval, planRemoval } from "@/workflows/remove.js";
import { planTracking, applyTracking, assertNoPendingOperation } from "@/workflows/track.js";
import { planUpdate } from "@/workflows/update/workflow.js";
import { validateRegistryFormat } from "@/workflows/validateFormat.js";
import { validateRegistry } from "@/workflows/validate.js";

function registryLayer(
  { cwd, cache, offline }: RegistryFlags,
  signal?: AbortSignal,
  history?: InstallationHistory,
) {
  const http = createFetchHttpLive(
    cache || offline ? { signal, cache: createProjectCache(cwd), offline } : { signal },
  );
  const settings = Layer.effect(
    ConfigTag,
    Effect.gen(function* () {
      const { config } = yield* readConfig(cwd);
      const plugins = yield* loadPlugins(config.plugins, cwd);
      if (history?.has("regpick.json")) {
        // Only data affecting the original file layout may come from Git.
        const { resolve } = yield* Effect.tryPromise({
          try: async () =>
            S.decodeUnknownSync(JsonConfigSchema)(
              parseJsonText(decodeUtf8(await history.read("regpick.json"))),
            ),
          catch: () => new ConfigError({ message: "Cannot read historical regpick.json." }),
        });
        return { ...config, resolve, plugins };
      }
      return { ...config, plugins };
    }),
  );
  return Layer.effect(
    RegistryPort,
    Effect.gen(function* () {
      const http = yield* HttpPort;
      const fs = yield* FileSystemPort;
      const config = yield* ConfigTag;
      const context = createAdapterContext(http, fs, cwd);
      if (history) context.fs = history.overlay(context.fs);
      return createRegistryService(
        [
          ...config.plugins.filter((plugin) => plugin.type === "registry-adapter"),
          new ShadcnRegistryAdapter(),
          new HttpRegistryAdapter(),
          new FileRegistryAdapter(),
          new DirectoryRegistryAdapter(),
        ],
        context,
        !!history,
      );
    }),
  ).pipe(Layer.provideMerge(settings), Layer.provide(http));
}

// Lock ownership covers service setup, recovery and the entire write operation.
function withWriteServices<R>(cwd: string, operation: Effect.Effect<void, AppError, R>) {
  return withProjectLock(
    cwd,
    operation.pipe(
      Effect.provideService(JournalPort, JournalService),
      Effect.provideService(LockfilePort, LockfileService),
    ),
  );
}

export function commandProgram(
  intent: CommandIntent,
  signal?: AbortSignal,
): Effect.Effect<CommandResult | void, AppError, FileSystemPort | PromptPort> {
  const { cwd } = intent.flags;
  switch (intent.command) {
    case "cache":
      return manageCache(intent, createProjectCache(cwd));
    case "status":
    case "doctor": {
      const access = readConfig(cwd).pipe(
        Effect.map(({ config }) => config.install.allowOutsideProject),
      );
      return inspectProject(cwd, intent.command, access).pipe(
        Effect.provideService(LockfilePort, LockfileService),
      );
    }
    case "init":
      return withWriteServices(
        cwd,
        Effect.andThen(recoverPending(cwd), initWorkflow(intent)).pipe(
          Effect.provide(InitConfigLive),
        ),
      );
    case "pack":
      if (intent.flags.format === "shadcn")
        return withWriteServices(
          cwd,
          Effect.gen(function* () {
            yield* assertNoPendingOperation(cwd);
            const { packBuild } = yield* Effect.promise(() => import("./workflows/shadcnBuild.js"));
            yield* packBuild(intent);
          }),
        );
      return withWriteServices(cwd, Effect.andThen(recoverPending(cwd), packWorkflow(intent)));
    case "list":
      return listWorkflow(intent).pipe(Effect.provide(registryLayer(intent.flags, signal)));
    case "validate":
      if (intent.flags.format === "shadcn") return validateRegistryFormat(intent);
      return validateRegistry(intent).pipe(Effect.provide(registryLayer(intent.flags, signal)));
    case "track": {
      const planning = Effect.gen(function* () {
        const history = yield* installationHistory(cwd, intent.flags.from, signal);
        return yield* planTracking(intent, history).pipe(
          Effect.provide(registryLayer(intent.flags, signal, history)),
        );
      });
      if (intent.flags.dryRun)
        return planning.pipe(
          Effect.map(({ result }) => result),
          Effect.provideService(LockfilePort, LockfileService),
        );
      return withWriteServices(
        cwd,
        Effect.gen(function* () {
          yield* assertNoPendingOperation(cwd);
          const pending = yield* planning;
          yield* showTrackingPlan(pending.result);
          yield* applyTracking(intent, pending);
        }),
      );
    }
    case "remove": {
      const planning = Effect.gen(function* () {
        const sources = intent.flags.registry
          ? (yield* readConfig(cwd)).config.registry.sources
          : {};
        return yield* planRemoval(intent, sources);
      });
      if (intent.flags.dryRun)
        return planning.pipe(
          Effect.map(({ inspection }) => inspection.result),
          Effect.provideService(LockfilePort, LockfileService),
        );
      return withWriteServices(
        cwd,
        Effect.gen(function* () {
          yield* recoverPending(cwd);
          const pending = yield* planning;
          yield* showRemovalPlan(pending.inspection.result);
          yield* applyRemoval(intent, pending);
        }),
      );
    }
    case "add":
    case "update": {
      const registry = registryLayer(intent.flags, signal);
      const planning = intent.command === "add" ? planAdd(intent) : planUpdate(intent);
      if (intent.flags.dryRun) {
        return planning.pipe(
          Effect.flatMap((pending) => previewInstallation(intent.command, intent.flags, pending)),
          Effect.provide(registry),
          Effect.provideService(LockfilePort, LockfileService),
        );
      }
      const install = planning.pipe(
        Effect.flatMap((pending) => {
          if ("reason" in pending) {
            const summary = showNoChanges(pending.reason, checkedScope(pending.bases));
            if (!intent.flags.saveBase || !pending.bases.length) return summary;
            return Effect.gen(function* () {
              const count = yield* saveBases(cwd, pending.bases);
              yield* (yield* PromptPort).info(`Saved merge bases: ${count}`);
              yield* summary;
            });
          }
          return applyInstallation(intent.command, intent.flags, pending).pipe(
            Effect.provideService(ExecPort, ExecService),
            Effect.provideServiceEffect(FileWriter, Effect.map(FileSystemPort, createFileWriter)),
          );
        }),
      );
      return withWriteServices(
        cwd,
        Effect.andThen(
          intent.command === "update" && intent.flags.expectPlan
            ? assertNoPendingOperation(cwd)
            : recoverPending(cwd),
          install,
        ).pipe(Effect.provide(registry)),
      );
    }
  }
}

export function runCommand(intent: CommandIntent, signal: AbortSignal) {
  const prompts =
    "json" in intent.flags && intent.flags.json
      ? Layer.succeed(PromptPort, nonInteractive)
      : createClackPromptLive();
  return commandProgram(intent, signal).pipe(
    Effect.flatMap((result) => presentCommand(intent, result)),
    Effect.provide(Layer.merge(createNodeFileSystemLive(), prompts)),
  );
}
