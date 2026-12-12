import { Cause, Effect } from "effect";
import { styleText } from "node:util";

import { CommandContextTag } from "@/core/context.js";
import { type AppError, toAppError } from "@/core/errors.js";
import { withProjectLock } from "@/execution/projectLock.js";
import { recoverPending } from "@/workflows/recover.js";
import { inspectProject } from "@/workflows/inspect.js";
import { buildRootLayer } from "@/interfaces/bootstrap/container.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { addWorkflow } from "@/workflows/add/workflow.js";
import { initWorkflow } from "@/workflows/init/workflow.js";
import { listWorkflow } from "@/workflows/list/workflow.js";
import { packWorkflow } from "@/workflows/pack/workflow.js";
import { updateWorkflow } from "@/workflows/update/workflow.js";

function printHelp(): void {
  console.log(`
Usage:
  regpick init
  regpick list [registry-name-or-url]
  regpick add <registry-name-or-url> [components...]
  regpick update [--diff | --check]
  regpick status
  regpick doctor
  regpick pack <directory> [manifest.json]

Options:
  --cwd=<path>           Working directory (default: current directory)
  --force                Replace an existing config (init) or manifest (pack)
  --all                  Select all items in add or update
  --select=a,b,c         Select explicit names for add (alias --components)
  --overwrite            Replace conflicting files even when configured to skip
  --dry-run              Preview add or update without writing files or running installs
  --diff                 Preview changes with a unified diff (implies --dry-run)
  --check                Preview updates and exit nonzero if changes are pending
  --yes                  Skip confirmation prompts where safe
  --help                 Show this help
`);
}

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

    const intent = parseCliArgs(process.argv.slice(2));
    if (!intent) {
      printHelp();
      return;
    }
    const context = { cwd: intent.flags.cwd, command: intent.command };

    const readOnly =
      intent.command === "list" ||
      intent.command === "status" ||
      intent.command === "doctor" ||
      ("dryRun" in intent.flags && intent.flags.dryRun);
    console.log(styleText("cyan", "regpick"));

    const executeCommand = Effect.gen(function* () {
      const prompt = yield* PromptPort;
      if (!readOnly) yield* recoverPending(context.cwd);

      switch (intent.command) {
        case "status":
        case "doctor":
          yield* inspectProject(intent.flags.cwd, intent.command);
          break;
        case "add":
          yield* addWorkflow(intent);
          break;
        case "init":
          yield* initWorkflow(intent);
          break;
        case "list":
          yield* listWorkflow(intent);
          break;
        case "pack":
          yield* packWorkflow(intent);
          break;
        case "update":
          yield* updateWorkflow(intent);
          break;
      }

      yield* prompt.outro(styleText("green", "Done."));
    });

    const program = executeCommand.pipe(
      Effect.provide(buildRootLayer({ signal: abortController.signal })),
      Effect.provideService(CommandContextTag, context),
    );
    yield* readOnly ? program : withProjectLock(context.cwd, program);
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
