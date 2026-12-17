import { Effect, Exit, Layer } from "effect";
import { Console } from "node:console";
import { createRequire } from "node:module";
import { styleText } from "node:util";

import { ProjectLive } from "@/execution/projectLayer.js";
import { nonInteractive } from "@/interfaces/prompt/nonInteractive.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { reportError } from "@/interfaces/cli/errors.js";
import { runCommand } from "@/bootstrap.js";
import { operationError } from "@/core/errors.js";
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

const run = Effect.fnUntraced(function* (signal: AbortSignal) {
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
    ? yield* start(args[0] === "add" || args[0] === "track" ? args[0] : undefined)
    : args;
  if (selected.length === 1 && selected[0] === "demo") {
    const { demo } = yield* Effect.promise(() => import("./demo.js"));
    return yield* demo(signal);
  }
  if (
    guided &&
    (selected[0] === "track" || (selected[0] === "preview" && selected[1] === "track"))
  ) {
    const { guideTracking } = yield* Effect.promise(() => import("./trackGuide.js"));
    const track = yield* guideTracking(selected, signal);
    if (track) process.exitCode = yield* runCommand(track, signal);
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
  process.exitCode = yield* runCommand(intent, signal);
});

const controller = new AbortController();
const interrupt = () => controller.abort();
const fatal = (reason: unknown) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  console.error(styleText("red", `\n[Fatal Error] ${terminalText(message)}`));
  process.exit(1);
};

// A signal interrupts the root fiber. Give its finalizers time to finish
// the active mutation, release the lock and close any prompt before returning.
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
process.on("uncaughtException", fatal);
process.on("unhandledRejection", fatal);
try {
  const prompts = json ? Layer.succeed(PromptPort, nonInteractive) : createClackPromptLive();
  const { signal } = controller;
  const exit = await Effect.runPromiseExit(
    run(signal).pipe(Effect.provide(Layer.merge(ProjectLive, prompts))),
    { signal },
  );
  if (Exit.isFailure(exit)) {
    const error = operationError(exit.cause, signal);
    if (json) writeJsonError(error);
    else reportError(error);
    process.exitCode = 1;
  }
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
  process.off("uncaughtException", fatal);
  process.off("unhandledRejection", fatal);
}
