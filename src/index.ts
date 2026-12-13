import { Cause, Effect } from "effect";
import { Console } from "node:console";
import { createRequire } from "node:module";
import { styleText } from "node:util";

import { runCommand } from "@/bootstrap.js";
import { type AppError, toAppError } from "@/core/errors.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { writeJson, writeJsonError } from "@/interfaces/cli/output.js";
import { schemaVersion } from "@/interfaces/result.js";
import { hasInteractiveTerminal } from "@/interfaces/prompt/clack.js";
import { terminalText } from "@/interfaces/terminal.js";

const args = process.argv.slice(2);
const separator = args.indexOf("--");
// Recognize JSON even when argument validation fails. Keep ordinary config and
// plugin console messages off the machine-readable output stream.
const json = args.slice(0, separator < 0 ? args.length : separator).includes("--json");
if (json) globalThis.console = new Console(process.stderr);

const usage = `
Usage:
  regpick track @namespace/item [--from <commit>] [--dry-run]
  regpick track <registry> <components...> [--from <commit>]
  regpick update [components...] [--merge] [--check] [--diff]

Project commands:
  regpick add @namespace/item [@namespace/item...]   Use components.json
  regpick add <registry-name-or-url> [components...]
  regpick remove <component> [components...] [--registry <source>] [--dry-run]
  regpick status
  regpick doctor
  regpick init
  regpick list [registry-name-or-url]
  regpick cache list [--json]
  regpick cache clean [--yes]

Registry authors:
  regpick validate <file.json> --format shadcn   Check the JSON Schema only
  regpick validate <registry-name-or-url>        Check installing all items together
  regpick pack <directory> [manifest.json]

Options:
  --cwd=<path>           Working directory (default: current directory)
  --force                Replace an existing config (init) or manifest (pack)
  --all                  Select all items in add or update
  --select=a,b,c         Select explicit names for add (alias --components)
  --registry=<source>    Limit updates or removals to an alias, path or registry URL
  --exclude=a,b,c        Keep installed components at their current versions (repeatable)
  --overwrite            Replace conflicting files even when configured to skip
  --from=<commit>        Verify existing files at the original installation commit
  --portable             Save verified registry originals in .regpick/bases for the team
  --save-base            Store registry files for future merges on add or update
  --candidate=<file>     Preview a local registry release with --registry
  --expect-plan=<id>     Apply only the reviewed update. Still requires approval.
  --merge                Merge independent edits during update (implies --save-base)
  --cache                Cache registry responses and revalidate stale entries
  --offline              Use local or cached registry data and skip package installs
  --dry-run              Preview add, track, update or remove without changing the project
  --diff                 Preview changes with a unified diff (implies --dry-run)
  --check                Preview updates and exit nonzero if changes are pending
  --json                 JSON for list, validate, status, doctor, cache list and previews
  --yes                  Skip prompts without authorizing conflicting writes
  -v, --version          Print the installed Regpick version
  --help                 Show this help
`;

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
    const intent = parseCliArgs(args, hasInteractiveTerminal());
    if (!intent) {
      if (json) writeJson({ schemaVersion, status: "help", usage });
      else console.log(usage);
      return;
    }
    if (!json) console.log(styleText("cyan", "regpick"));
    process.exitCode = yield* runCommand(intent, abortController.signal);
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
