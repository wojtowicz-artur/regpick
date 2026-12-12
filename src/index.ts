import { Cause, Effect } from "effect";
import path from "node:path";
import { styleText } from "node:util";

import { CommandContextTag } from "@/core/context.js";
import { type AppError, toAppError } from "@/core/errors.js";
import { JournalPort } from "@/execution/journal/port.js";
import {
  determineRecoveryAction,
  executeRecovery,
  type RecoveryPorts,
} from "@/execution/journal/recovery.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { container } from "@/interfaces/bootstrap/container.js";
import { buildAddIntent } from "@/interfaces/cli/commands/addCli.js";
import { buildInitIntent } from "@/interfaces/cli/commands/initCli.js";
import { buildListIntent } from "@/interfaces/cli/commands/listCli.js";
import { buildPackIntent } from "@/interfaces/cli/commands/packCli.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { FileSystemPort } from "@/interfaces/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { addWorkflow } from "@/workflows/add/workflow.js";
import { initWorkflow } from "@/workflows/init/workflow.js";
import { listWorkflow } from "@/workflows/list/workflow.js";
import { packWorkflow } from "@/workflows/pack/workflow.js";
import { updateWorkflow } from "@/workflows/update/workflow.js";
import { buildUpdateIntent } from "@/interfaces/cli/commands/updateCli.js";

function printHelp(): void {
  console.log(`
Usage:
  regpick init
  regpick list [registry-name-or-url]
  regpick add <registry-name-or-url> [components...]
  regpick update
  regpick pack [directory]

Options:
  --cwd=<path>           Working directory (default: current directory)
  --all                  Select all items in add flow
  --select=a,b,c         Select explicit item names in add flow
  --overwrite            Replace conflicting files even when configured to skip
  --yes                  Skip confirmation prompts where safe
  --help                 Show this help
`);
}

export { defineConfig, type RegpickConfig } from "@/domain/configModel.js";

function run() {
  return Effect.gen(function* () {
    const abortController = new AbortController();

    const handleTerminate = (err?: Error) => {
      if (!abortController.signal.aborted) {
        abortController.abort(err);
      }
      if (err instanceof Error) {
        console.error(styleText("red", `\n[Fatal Error] ${err.message}`));
      }
      process.exit(1);
    };

    process.on("SIGINT", () => handleTerminate());
    process.on("SIGTERM", () => handleTerminate());
    process.on("uncaughtException", handleTerminate);
    process.on("unhandledRejection", (reason) =>
      handleTerminate(reason instanceof Error ? reason : new Error(String(reason))),
    );

    const parsed = parseCliArgs(process.argv.slice(2));
    const command = parsed.positionals[0];

    if (!command || parsed.flags.help) {
      printHelp();
      return;
    }

    const context = {
      cwd: parsed.flags.cwd ? path.resolve(process.cwd(), String(parsed.flags.cwd)) : process.cwd(),
      args: parsed,
    };

    console.log(styleText("cyan", "regpick"));

    const executeCommand = Effect.gen(function* () {
      const journal = yield* JournalPort;
      const fs = yield* FileSystemPort;
      const lockfileOpts = yield* LockfilePort;
      const prompt = yield* PromptPort;

      const pendingEntry = yield* journal.read(context.cwd);
      if (pendingEntry) {
        const action = determineRecoveryAction(pendingEntry);
        if (action !== "none" && action !== "cleanup_journal") {
          yield* prompt.warn(
            styleText(
              "yellow",
              `Previous incomplete operation detected. Recovering (${action})...`,
            ),
          );

          const ports: RecoveryPorts = {
            removeFile: (p: string) => fs.remove(p),
            restoreLockfile: (file, backup) => lockfileOpts.write(path.dirname(file), backup),
            deleteJournalEntry: (_id: string) => journal.clear(context.cwd),
            warn: (msg: string) => prompt.warn(styleText("yellow", msg)),
          };

          const result = yield* Effect.either(executeRecovery(pendingEntry, ports));
          if (result._tag === "Left") {
            yield* prompt.error(styleText("red", `Recovery failed: ${result.left.message}`));
          } else {
            yield* prompt.outro(styleText("green", "Recovery completed."));
          }
        }
      }

      switch (command) {
        case "add":
          yield* addWorkflow(buildAddIntent(parsed));
          break;
        case "init":
          yield* initWorkflow(buildInitIntent(parsed));
          break;
        case "list":
          yield* listWorkflow(buildListIntent(parsed));
          break;
        case "pack":
          yield* packWorkflow(buildPackIntent(parsed));
          break;
        case "update":
          yield* updateWorkflow(buildUpdateIntent(parsed));
          break;
        default:
          yield* prompt.error(`Unknown command: ${command}`);
          printHelp();
          process.exitCode = 1;
          return;
      }

      yield* prompt.outro(styleText("green", "Done."));
    });

    yield* executeCommand.pipe(
      Effect.provide(container),
      Effect.provideService(CommandContextTag, context),
    );
  });
}

function handleAppError(error: AppError, write: (message: string) => void): void {
  if (error._tag === "UserCancelled") {
    write(error.message);
    return;
  }

  let msg = `[${error._tag || "Error"}] ${error.message}`;

  if (error.cause) {
    if (error.cause instanceof Error) {
      msg += `\n\nCause:\n${error.cause.stack || error.cause.message}`;
    } else if (typeof error.cause === "object") {
      try {
        msg += `\n\nCause:\n${JSON.stringify(error.cause, null, 2)}`;
      } catch {
        msg += `\n\nCause: ${String(error.cause)}`;
      }
    } else {
      msg += `\n\nCause: ${String(error.cause)}`;
    }
  }

  write(msg);
}

Effect.runPromise(
  run().pipe(
    Effect.catchAllCause((cause) =>
      Effect.sync(() => {
        handleAppError(toAppError(Cause.squash(cause)), console.error);
        process.exitCode = 1;
      }),
    ),
  ),
);
