import { Cause, Effect } from "effect";
import { Console } from "node:console";
import { createRequire } from "node:module";
import { styleText } from "node:util";

import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { runCommand } from "@/bootstrap.js";
import { type AppError, toAppError } from "@/core/errors.js";
import { cliUsage } from "@/interfaces/cli/help.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { writeJson, writeJsonError } from "@/interfaces/cli/output.js";
import { schemaVersion } from "@/interfaces/result.js";
import { start, needsMenu } from "@/interfaces/cli/start.js";
import { createClackPromptLive, hasInteractiveTerminal } from "@/interfaces/prompt/clack.js";
import { terminalText } from "@/interfaces/terminal.js";

const args = process.argv.slice(2);
const separator = args.indexOf("--");
// Recognize JSON even when argument validation fails. Keep ordinary config and
// plugin console messages off the machine-readable output stream.
const json = args.slice(0, separator < 0 ? args.length : separator).includes("--json");
if (json) globalThis.console = new Console(process.stderr);

function run() {
  return Effect.gen(function* () {
    const abortController = new AbortController();

    const handleTerminate = (err?: Error) => {
      if (!abortController.signal.aborted) {
        abortController.abort(err);
      }
      if (err instanceof Error) {
        console.error(styleText("red", `\n[Fatal Error] ${terminalText(err.message)}`));
      }
      process.exit(1);
    };

    process.on("SIGINT", () => handleTerminate());
    process.on("SIGTERM", () => handleTerminate());
    process.on("uncaughtException", handleTerminate);
    process.on("unhandledRejection", (reason) =>
      handleTerminate(reason instanceof Error ? reason : new Error(String(reason))),
    );

    // Read the installed manifest, including after a release-time version bump.
    // This must not depend on the caller's cwd or evaluate project configuration.
    const options = args.filter((arg) => arg !== "--json");
    if (options.length === 1 && (options[0] === "--version" || options[0] === "-v")) {
      const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
      if (json) writeJson({ schemaVersion, status: "version", version });
      else console.log(version);
      return;
    }
    const interactive = hasInteractiveTerminal();
    const guided = needsMenu(args, interactive, process.env.CI);
    const selected = guided
      ? yield* start(args[0] === "add" || args[0] === "track" ? args[0] : undefined).pipe(
          Effect.provide(createClackPromptLive()),
        )
      : args;
    if (selected.length === 1 && selected[0] === "demo") {
      const { demo } = yield* Effect.promise(() => import("./demo.js"));
      return yield* demo(abortController.signal);
    }
    if (
      guided &&
      (selected[0] === "track" || (selected[0] === "preview" && selected[1] === "track"))
    ) {
      const { guideTracking } = yield* Effect.promise(() => import("./trackGuide.js"));
      const track = yield* guideTracking(selected, abortController.signal).pipe(
        Effect.provide(createClackPromptLive()),
        Effect.provide(createNodeFileSystemLive()),
      );
      if (track) process.exitCode = yield* runCommand(track, abortController.signal);
      return;
    }
    const intent = parseCliArgs(selected, interactive);
    if (!intent) {
      const usage = cliUsage(selected);
      if (json) writeJson({ schemaVersion, status: "help", usage });
      else console.log(usage);
      return;
    }
    if (intent.command === "review") globalThis.console = new Console(process.stderr);
    else if (!json && intent.command !== "completion") console.log(styleText("cyan", "regpick"));
    process.exitCode = yield* runCommand(intent, abortController.signal);
  });
}

function handleAppError(error: AppError, write: (message: string) => void): void {
  if (error._tag === "UserCancelled") {
    write(error.message);
    return;
  }

  let msg = `[${error._tag || "Error"}] ${error.message}`;

  if (error.message.startsWith("Unknown components:"))
    msg += "\nRun regpick list <registry> to check names or regpick add to choose interactively.";
  if (error.message.includes("requires components.json"))
    msg +=
      "\nSet up shadcn first (npx shadcn@latest init). Regpick init only configures Regpick. Try regpick demo without shadcn.";
  if (error.message.startsWith("Specify a registry for list"))
    msg += "\nTry regpick list ./registry.json or run regpick demo for an offline example.";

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
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const error = toAppError(Cause.squash(cause));
        if (json) writeJsonError(error);
        else handleAppError(error, (message) => console.error(terminalText(message)));
        process.exitCode = 1;
      }),
    ),
  ),
);
