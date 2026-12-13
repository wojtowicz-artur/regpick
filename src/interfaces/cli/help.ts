import type { CommandIntent } from "@/domain/models/intent.js";
import { helpCommand, supportedOptions, type OptionName } from "./parser.js";

type Command = CommandIntent["command"];
const commands: Record<Command, [string[], string]> = {
  track: [
    [
      "track @namespace/item [--from <commit>] [--dry-run]",
      "track <registry> <components...> [--from <commit>]",
    ],
    `Verify originals and save merge bases while leaving your code and packages unchanged.
Start with regpick track @shadcn/button --diff
For local edits or a retained "use client" with rsc disabled, supply the installation commit.
  regpick track @shadcn/button --from <install-commit> --portable --dry-run --json
A mismatch blocks the whole group and exits 1. Review the matching registry version.
Existing records stay unchanged. To share their bases, preview regpick update --portable --diff`,
  ],
  update: [
    ["update [components...] [--merge] [--check] [--diff]"],
    `Review incoming changes and conflicts before applying an update.
  regpick update --merge --diff
  regpick update --merge --check --json
--check exits 1 for any pending update. A successful --diff can still contain conflicts.
Run regpick doctor separately to check the local project.
For a reviewed plan, repeat the selection and options with --expect-plan <id> instead of preview flags.`,
  ],
  add: [
    ["add @namespace/item [@namespace/item...]", "add <registry-name-or-url> [components...]"],
    "Install source files and dependencies. Preview with regpick add @shadcn/button --diff",
  ],
  remove: [
    ["remove <component> [components...] [--registry <source>] [--dry-run]"],
    "Preview removal first. Modified and unverified files stay on disk.",
  ],
  status: [["status"], "Compare tracked files with recorded hashes without fetching a registry."],
  doctor: [
    ["doctor"],
    "Check local files, portable bases and package declarations. Issues exit 1. Check upstream changes separately with regpick update --check",
  ],
  init: [["init"], "Create a Regpick project configuration in the working directory."],
  list: [["list [registry-name-or-url]"], "List available components without installing them."],
  cache: [
    ["cache list [--json]", "cache clean [--yes]"],
    "Inspect or clear private cache entries for this project. Clearing private merge bases can prevent future merges.",
  ],
  validate: [
    ["validate <file.json> --format shadcn", "validate <registry-name-or-url>"],
    "Use --format shadcn for local schema validation. The default checks installing all items together.",
  ],
  pack: [
    ["pack <directory> [manifest.json]"],
    "Build a registry manifest from a source directory.",
  ],
};

const options: Record<OptionName, string> = {
  cwd: "--cwd=<path>           Select the project directory",
  force: "--force                Replace an existing config or manifest",
  all: "--all                  Select all items",
  select: "--select=a,b,c         Select explicit names for add",
  components: "--components=a,b,c     Alias for --select",
  registry: "--registry=<source>    Limit the selection to an alias, path or registry URL",
  exclude: "--exclude=a,b,c        Keep installed versions of selected components (repeatable)",
  overwrite: "--overwrite            Replace conflicting files even when configured to skip",
  from: "--from=<commit>        Verify files at the original installation commit",
  portable:
    "--portable             Save verified registry originals in .regpick/bases for the team",
  "save-base": "--save-base            Store registry files for future merges",
  candidate: "--candidate=<file>     Preview a local registry release with --registry",
  "expect-plan": "--expect-plan=<id>     Apply only the reviewed update. Still requires approval.",
  merge: "--merge                Merge independent edits (implies --save-base)",
  format: "--format=shadcn        Check a local registry or registry item against its schema",
  cache: "--cache                Cache registry responses and revalidate stale entries",
  offline: "--offline              Use local or cached data and skip package installs",
  "dry-run": "--dry-run              Preview without changing the project",
  diff: "--diff                 Preview changes with a unified diff (implies --dry-run)",
  check: "--check                Preview updates and exit nonzero for pending changes",
  json: "--json                 Return JSON. Write commands require a preview.",
  yes: "--yes                  Skip prompts without authorizing conflicting writes",
  help: "--help                 Show help for the selected command",
};

export function cliUsage(args: string[]) {
  const command = helpCommand(args);
  const names = command ? [command] : (Object.keys(commands) as Command[]);
  const lines = names.flatMap((name) => commands[name][0].map((example) => "  regpick " + example));
  const keys: readonly OptionName[] = command
    ? ["cwd", ...supportedOptions[command], "help"]
    : (Object.keys(options) as OptionName[]);
  return [
    "",
    "Usage:",
    ...lines,
    "",
    command
      ? commands[command][1]
      : "Run regpick <command> --help for examples and supported options.",
    "",
    "Options:",
    ...keys.map((key) => "  " + options[key]),
    ...(!command ? ["  -v, --version          Print the installed Regpick version"] : []),
    "",
  ].join("\n");
}
