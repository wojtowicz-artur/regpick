import type { CommandIntent } from "@/domain/models/intent.js";
import {
  helpTopic,
  parseOptions,
  supportedOptions,
  previewOptions,
  type OptionName,
} from "./options.js";

type Command = CommandIntent["command"];
const commands: Record<Command, [string[], string]> = {
  completion: [
    ["completion <bash|zsh>"],
    `Print a completion script for the regpick command. Load it in the current shell.
  Bash   source <(regpick completion bash)
  Zsh    source <(regpick completion zsh)
Enable compinit first in Zsh. Tab completes commands, options and common values.
No startup files are modified. Regenerate saved scripts after upgrading.`,
  ],
  review: [
    ["review <projects.json> --candidate <release.json>"],
    `Compare one local candidate across trusted checkouts or v4 summary files.
  regpick review projects.json --candidate release.json --check --format json
Use a JSON array with project, owner, optional profile and either cwd plus registry
or artifact. Resolve cwd and artifact from the roster directory.
  [{"project":"Store","owner":"Web","cwd":"apps/store","registry":"@ui"}]
Local checks run trusted config, plugins and TypeScript. No updates are applied.
With --check, blocked or incomplete reports exit 2. Invalid inputs exit 1.`,
  ],
  conflicts: [
    [
      "conflicts update [components...] [--registry <source>] [--exclude <names>] [--merge]",
      "conflicts add <registry> <components...>",
    ],
    `Review file, CSS, JSON and package conflicts without writing.
  regpick conflicts update --merge --check --json
  regpick conflicts add ./registry.json button card
With --check, conflicts exit 2. Errors exit 1. Unverified packages are warnings.
An empty report does not approve an installation.`,
  ],
  track: [
    [
      "track                             Interactive review in a terminal",
      "track @namespace/item [--from <commit>] [--dry-run]",
      "track <registry> <components...> [--from <commit>]",
    ],
    `Verify originals and save merge bases while leaving your code and packages unchanged.
Run regpick track to discover local shadcn candidates, review changes and choose a Git commit.
Start with regpick track @shadcn/button --diff
For local edits or a retained "use client" with rsc disabled, supply the installation commit.
  regpick track @shadcn/button --from <install-commit> --portable --dry-run --json
A mismatch blocks the whole group and exits 1. Review the matching registry version.
Existing records stay unchanged. To share their bases, preview regpick update --portable --diff`,
  ],
  update: [
    [
      `update [components...] [--merge] ${previewOptions.update.map((name) => `[--${name}]`).join(" ")}`,
    ],
    `Run regpick update without arguments in a terminal outside CI to try merges,
select components, inspect file diffs and approve or cancel the update.
Review CSS variables and JSON properties individually. Keep the local value,
accept the registry value or skip the component. Owners must agree.

Start with a read-only preview
  regpick update --explain          Show origins, plugins and targets
  regpick update --merge --diff     Review changes and conflict guidance
  regpick update --merge --typecheck --tsconfig tsconfig.app.json
  regpick doctor --bases           Check local files and merge bases

In an interactive update with multiple conflicts, choose Review several files
to compare selected diffs and keep local edits or accept registry versions together.

Check for pending updates in CI
  regpick update --merge --check --json
  regpick update --registry @acme --candidate ./release.json --merge --check --json
--check exits 1 for any pending update. A successful --diff can still contain conflicts.

To apply a reviewed plan, repeat the selection and options with --expect-plan <id> instead of preview flags.`,
  ],
  add: [
    ["add @namespace/item [@namespace/item...]", "add <registry-name-or-url> [components...]"],
    "Interactive add saves private originals by default. With --yes or in CI, use --save-base to opt in. Run regpick add to choose a source. With components.json, preview with regpick add @shadcn/button --diff",
  ],
  remove: [
    ["remove <component> [components...] [--registry <source>] [--dry-run]"],
    "Preview removal first. Modified and unverified files stay on disk.",
  ],
  status: [["status"], "Compare tracked files with recorded hashes without fetching a registry."],
  doctor: [
    ["doctor [--bases]"],
    "Check files, shared CSS and JSON, merge bases and package declarations. Issues exit 1. Check upstream changes separately with regpick update --check",
  ],
  create: [
    ["create", "create registry <name>", "create plugin <name> --type <source|transform|resource>"],
    `Start a registry or plugin in a new directory. Run regpick create for a guided setup.
  regpick create registry team-ui --dry-run
  regpick create plugin team-tokens --type resource --yes
Use a lowercase name, digits and hyphens, starting with a letter.
No existing directory is replaced. Run npm install and npm test in the new directory.`,
  ],
  config: [
    ["config [show]", "config get <key>", "config set <key> <value>", "config unset <key>"],
    `Show effective settings or edit local overrides. Use --dry-run before --yes.
  regpick config set install.packageManager pnpm
  regpick config set install.overwritePolicy skip
  regpick config set registry.preferManifestTarget false
  regpick config unset install.overwritePolicy
Edit other settings directly in your config. Use regpick registry for aliases.`,
  ],
  registry: [
    [
      "registry [list]",
      "registry get <alias>",
      "registry add <alias> <source>",
      "registry set <alias> <source>",
      "registry remove <alias>",
    ],
    `Manage registry.sources without downloading components. Use set to replace an alias.
  regpick registry add ui ./registry.json --dry-run
  regpick registry add ui ./registry.json --yes
  regpick list ui
Removal only clears a local alias. Installed components stay tracked.`,
  ],
  init: [["init"], "Create a Regpick project configuration in the working directory."],
  list: [["list [registry-name-or-url]"], "List available components without installing them."],
  cache: [
    ["cache list [--json]", "cache clean [--http-only] [--yes]"],
    "Inspect or clear private cache entries for this project. Clearing private merge bases can prevent future merges.",
  ],
  validate: [
    [
      "validate <directory> --format shadcn [--registry @namespace] [--select a,b]",
      "validate <file.json> --format shadcn",
      "validate <registry-name-or-url>",
    ],
    `After shadcn build, check each item with its declared local dependencies.
  regpick validate public/r --format shadcn --registry @acme --json
With --format shadcn, a single JSON file gets a schema check only.
Native validation also checks relative imports for each component and its dependencies.`,
  ],
  pack: [
    [
      "pack <directory> [release.json] --format shadcn [--registry @namespace] [--select a,b]",
      "pack <directory> [manifest.json]",
    ],
    `Pack the checked output of shadcn build for review with update --candidate.
  regpick pack public/r release.json --format shadcn --registry @acme
Without --format, build a registry manifest from TS and TSX source files.
Literal relative imports of sibling modules populate registryDependencies.
Choose a separate .json file. --force stops if the manifest changes during packing.`,
  ],
};

const options: Record<OptionName, string> = {
  cwd: "--cwd=<path>           Select the project directory",
  force: "--force                Replace an existing config or manifest",
  all: "--all                  Select all items",
  select: "--select=a,b,c         Choose items with their registry dependencies",
  registry: "--registry=<source>    Select a registry or name a shadcn build namespace",
  exclude: "--exclude=a,b,c        Keep installed versions of selected components (repeatable)",
  overwrite:
    "--overwrite            Replace conflicting files. Local CSS and JSON edits stay protected",
  from: "--from=<commit>        Verify files at the original installation commit",
  portable:
    "--portable             Save verified registry originals in .regpick/bases for the team",
  "http-only": "--http-only            Clear HTTP responses and keep private originals",
  "no-save-base": "--no-save-base         Skip automatic private originals on interactive add",
  "save-base": "--save-base            Store registry files for future merges",
  "max-rows": "--max-rows=<n>         Limit Markdown rows, showing problems first",
  candidate: "--candidate=<file>     Preview a local registry release with --registry",
  "expect-plan": "--expect-plan=<id>     Apply only the reviewed update. Still requires approval.",
  merge: "--merge                Merge independent edits (implies --save-base)",
  type: "--type=<kind>          Choose a source, transform or resource plugin",
  format: "--format=shadcn        Use a local shadcn document or build directory",
  cache: "--cache                Cache registry responses and revalidate stale entries",
  offline: "--offline              Use local or cached data and skip package installs",
  "dry-run": "--dry-run              Preview without changing the project",
  diff: "--diff                 Preview changes with a unified diff (implies --dry-run)",
  explain: "--explain              Preview component origins, plugin versions and targets",
  typecheck:
    "--typecheck            Preview with the project's trusted TypeScript compiler. No writes.",
  tsconfig:
    "--tsconfig=<path>      Select a project config for --typecheck (default tsconfig.json)",
  bases:
    "--bases                Inspect stored originals per file. Doctor also compares Git HEAD and reports extra portable bases. Preview only.",
  check: "--check                Preview updates and exit nonzero for pending changes",
  json: "--json                 Return JSON. Write commands require a preview.",
  yes: "--yes                  Skip prompts without authorizing conflicting writes",
  help: "--help                 Show help for the selected command",
};

const reviewOptions: Partial<Record<OptionName, string>> = {
  candidate: "--candidate=<file>     Self-contained local registry JSON",
  format: "--format=markdown|json  Markdown table (default) or full ReadinessEvaluation",
  check: "--check                Exit 2 for blocked or incomplete projects",
};

const conflictOptions: Partial<Record<OptionName, string>> = {
  check: "--check                Exit 2 when conflicts are found",
  merge: "--merge                Try merging independent edits in memory for updates",
};

const groups: Record<string, Partial<Record<Command, string>>> = {
  Project: {
    init: "Create a configuration file",
    create: "Start a registry or plugin project",
    config: "Inspect settings and edit local overrides",
    registry: "List, add, change or remove registry aliases",
    list: "Browse a registry",
    add: "Install components and dependencies",
    track: "Record originals for existing files",
    remove: "Remove tracked components",
  },
  Review: {
    review: "Compare candidate readiness across applications",
    status: "Compare local files with recorded hashes",
    doctor: "Check project health and dependencies",
    conflicts: "Report resource conflicts before add or update",
    update: "Review or apply upstream changes",
  },
  Maintenance: {
    completion: "Generate Bash or Zsh completions",
    validate: "Check a registry or shadcn build",
    pack: "Build a registry manifest or review candidate",
    cache: "Inspect or clear the project cache",
  },
};

export function cliUsage(args: string[]) {
  const command = helpTopic(parseOptions(args).positionals);
  if (command === "demo")
    return "Usage: regpick demo\nTry an offline install, merge, conflict and removal in a temporary project. No options required.";
  if (command === "start")
    return `Getting started with Regpick

Choose a starting point. Preview commands leave project files unchanged.

First time here?
  regpick demo                     Try a temporary offline project
  regpick                          Open the interactive menu
  regpick add                      Choose a source and preview or install
  Regpick init is optional. For @shadcn, set up components.json with shadcn first.

New component from a local registry
  regpick list ./registry.json
  regpick preview add ./registry.json button --diff
  Replace button with a name from the list. Configuration is optional.

Existing shadcn component
  regpick track                    Review existing files interactively
  regpick preview track @shadcn/button
  If you edited the file, see regpick help track for --from.

Already tracking components
  regpick status
  regpick update                      Review and apply in a terminal
  regpick preview update --merge --diff
  regpick conflicts update --merge

Publishing a registry
  regpick create registry team-ui
  regpick validate ./team-ui/registry.json

Checking a release across applications
  regpick help review                 Define the list of trusted applications
  regpick review projects.json --candidate release.json --check --format json
  Exit 2 means at least one check is blocked or incomplete.

Shell completion
  regpick help completion             Set up Bash or Zsh

After review, use regpick help <command> for write options.
For example, regpick add ./registry.json button --save-base installs
the component and saves the original for future merges.`;
  if (command === "preview")
    return `Usage: regpick preview <add|track|update|remove> [arguments] [options]

Preview a change without applying it. Equivalent to adding --dry-run.
  regpick preview add @shadcn/button --diff
  regpick preview track @shadcn/button
  regpick preview update --merge --json
  regpick preview remove button

Use regpick help <command> for supported options.
Preview flags such as --diff still prevent writes when you omit preview.`;
  if (!command)
    return [
      "Usage: regpick <command> [options]",
      "",
      "Start here",
      "  regpick help start                Choose a workflow",
      "  regpick demo                      Try an offline example",
      "  regpick                           Interactive menu in a terminal",
      "  regpick add                       Choose a registry interactively",
      "  regpick preview update --merge --json",
      ...Object.entries(groups).flatMap(([title, entries]) => [
        "",
        title,
        ...Object.entries(entries).map(
          ([name, description]) => "  " + name.padEnd(12) + description,
        ),
      ]),
      "",
      "Run regpick help preview for all four preview commands.",
      "",
      "Use --cwd=<path> to select a project and --version to check the CLI.",
      "Run regpick <command> --help for examples and supported options.",
    ].join("\n");

  const [examples, description] = commands[command];
  const overrides =
    command === "review" ? reviewOptions : command === "conflicts" ? conflictOptions : {};
  const keys: OptionName[] = ["cwd", ...supportedOptions[command], "help"];
  return [
    "",
    "Usage:",
    ...examples.map((example) => "  regpick " + example),
    "",
    description,
    "",
    "Options:",
    ...keys.map((key) => "  " + (overrides[key] ?? options[key])),
    "",
  ].join("\n");
}
