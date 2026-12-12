---
title: Command Stories
---

:::caution[Check your CLI version]
[Install Regpick 0.34.0](/getting-started/) in the project where you run these examples. Regpick 0.22.0 can ignore `--dry-run` and `--diff` and still write files.
:::

## Initialize a project

Run `npx regpick init` to create a configuration with defaults in the project directory.
Regpick chooses the file format based on your project. See the [configuration reference](/configuration_reference/)
to customize output paths, registry aliases, and installation behavior.

When the file already exists, you can confirm replacement interactively.
Regpick keeps the file when input or output is redirected. Use `--yes` to
keep it without prompting in a terminal or `--force` to reset it to defaults.
Initialization only changes the config in the requested directory.

## Browse a registry

Run `npx regpick list ui` with `ui` defined in `registry.sources`.
The CLI resolves the alias and lists the number of items, each item's name, and its type.
You can pass a URL or local path directly. If you omit the argument, the CLI uses the
first configured source or asks for one in a terminal. In scripts, specify a
source if the project has no configured registries.

If loading the source fails, check the URL, the working directory, and the registry path.
For a local directory, make sure it contains `registry.json`.

## Install components

You get the source files for the components you pick, plus any components they need. If they need npm packages too, Regpick lists them before you confirm. For a peek at the [demo](/#demo) without writing files, [install Regpick 0.34.0](/getting-started/), download [demo.json](/demo.json) and run `npx regpick add ./demo.json button --dry-run` in the same folder.

To pick from a registry you’ve named `ui`, run `npx regpick add ui`. The CLI resolves registry dependencies,
plans output paths, and checks for existing files. When `install.overwritePolicy` is
`"prompt"`, you can overwrite or skip conflicts individually or apply a decision to
all remaining conflicts.

After confirmation, the CLI reads the files, rewrites import aliases, and runs transform
plugins. It records the pending operation in `.regpick-journal.json`, writes the files,
updates `regpick.lock.json`, and installs dependencies if you approved them.
If dependency installation fails after the files and lockfile are saved, the next write
command keeps both and warns you to check the dependencies with your package manager.

If writing the files was interrupted, the next write command attempts to remove newly
created files. Regpick checks their hashes first and stops if you have edited them.
If an older journal lacks a checksum, move the affected file to a safe location
and retry. Compare your saved copy with the result before discarding it.
Recovery also stops for directories, links outside the project, and unreadable state
files. The journal remains available so you can inspect it, back up your edits,
correct the problem, and retry. Regpick also restores overwritten project files from temporary
backups when their contents still match the interrupted write. Keep work in version
control in case the operating system clears those backups before recovery.

For unattended installs, specify names or `--all` and pass `--yes`.
Regpick checks these options before opening a journal. With input or output
redirected, it cannot ask you to select components or confirm writes. Use
`--dry-run` with an explicit selection to review the plan first.

```bash
npx regpick add ui --select=button,card --yes
```

This approves dependency installation and overwrites files under the default policy.
Set `install.overwritePolicy` to `"skip"` to preserve existing files.
A missing registry dependency stops installation before any writes.

If you skip every file of a component, Regpick drops the dependencies needed
only by that component. Shared or explicitly selected dependencies remain.
If another selection needs the skipped component, Regpick uses its existing
installation from the same registry. Without one, the command stops before
writing. Use `add ui button --overwrite --diff` to review the conflicting
files before deciding whether to replace them.

Regpick compares package requests with the project's `dependencies`,
`devDependencies` and `optionalDependencies`. If a component needs `react@^18`
and the project declares `react@~18.3.0`, no install is needed. When multiple
components request a missing package, Regpick asks the package manager for one
range that satisfies all of them. A runtime request takes precedence over a
development request.

If one component requires `react@18` and another needs `react@19`, the preview
and installation both stop. Review the project declaration and each component
listed in the diagnostic. Choose compatible components or adjust the project
declaration first. Neither `--yes` nor `--overwrite` bypasses this check.

An update rechecks package requirements even when only a source file changes.
This includes requirements of unchanged registry dependencies. A conflict in
an unrelated component does not block a selective update. Regpick offers to
install only newly requested packages. Use `doctor` to find missing packages
that you skipped earlier.

Regpick treats `react@` like `react` and combines it with any explicit version
request for the same package. It passes specifications such as `ui@workspace:*`,
Git URLs and local paths through unchanged. When the registry supplies a path
without a package name, Regpick recognizes a matching source in `package.json`.
For example, npm can save `file:./ui` as `"@org/ui": "file:ui"`. A repeat
installation and `doctor` both recognize that declaration. For Git URLs use
the same URL and revision or provide an explicit package name.

Regpick warns when it cannot compare an existing
declaration with a request and keeps the project's declaration. If a missing
package has competing sources that Regpick cannot combine, choose a source in
`package.json` before retrying.

## Check for updates

Curious what’s changed since you grabbed that button? With [Regpick 0.34.0](/getting-started/), run `npx regpick update button --diff` to see the changes without applying them. Leave out `button` to check everything.

When you’re ready to update, run `npx regpick update`. Regpick groups installed components by their original registry.
For each file Regpick compares the last installed hash, local content, and transformed
registry content. Local edits and deletions survive updates to other files. Paths skipped
during the original installation stay excluded. Use `add --overwrite` to opt back in.
When a registry drops a path, Regpick stops tracking it and leaves the file on disk.

Use `--all` to select every update. `--yes` also approves installation of newly
declared packages. When a non-interactive update needs package approval,
Regpick stops before writing unless you provide `--yes`.
Both flags stop on conflicting local edits or a new target that
already exists. Review those files before using `update --overwrite` to replace them.
An unavailable registry or a missing component stops the update before any writes.

### Review conflicting files

Run `npx regpick update button` in a terminal. When both you and the registry
changed a file, choose what to do for that path.

| Choice | Effect |
| --- | --- |
| Show diff | Compare your current file with the incoming content after transforms, then return to the menu. |
| Keep local changes | Preserve your edits or deletion. For tracked files, the new registry hash becomes the baseline for future updates. |
| Accept registry version | Replace or restore this file only. |
| Skip component | Leave its installed version untouched. Skip updates that require it and drop dependencies no longer needed by the selection. |
| Abort | Cancel the entire update, including choices already made. |

If a new target already exists, keeping it local leaves it untracked. Use
`add --overwrite` to bring it under management later. For a tracked file,
`status` will show your local edits as modified. Regpick asks about that file
again when its registry content changes.

Regpick finishes the review before writing files or starting package installs.
With redirected input or output, name the components or use `--all` or `--yes`.
These runs stop on conflicts unless you explicitly add `--overwrite`. Previews
always show the plan without asking for decisions.

### Merge local edits

If you’ve already edited the file, start with `npx regpick update button --diff` on [Regpick 0.34.0](/getting-started/). You can see what changed before deciding what to keep.

If you’re about to install the button, save a copy of the original. Regpick can use it later to tell your edits apart from changes in the registry.

```bash
npx regpick add ui button --save-base
```

For an existing install, run `npx regpick update button --check` first. If it
is up to date, `npx regpick update button --save-base` records the current
registry content, even if you have edited your copy. If updates are already
available, this command performs a normal update. It saves the registry
content for all selected components and their required dependencies, even
when only some of them changed. Exclusions and skipped components stay out
of this selection. Regpick cannot reconstruct a
missing baseline from a newer release or your local changes.

When the next version arrives, review the proposed edits before applying them.

```bash
npx regpick update button --merge --diff
npx regpick update button --merge
```

Regpick compares the saved baseline, your file and the incoming version
after aliases and plugins. Independent line edits can be combined. Shared
edits appear once. Review the result and run your tests, since a line-based
merge cannot check the behavior of your code. `status` still reports your
customizations as modified. `--merge` also saves the new registry baseline
for next time. Use it again on subsequent updates.

Overlapping edits, ambiguous matches among repeated lines, missing or
corrupt baselines, deleted or untracked files,
binary data and changes beyond the merge limits stay in conflict. Regpick
never writes conflict markers. Resolve these paths interactively or stop and
edit them yourself. An unresolved conflict blocks the whole unattended update.
The CLI rejects combining `--merge` and `--overwrite`.

In a JSON preview, a file with `action: "merge"` counts as modified. A conflict
can include `mergeIssue` with `overlap`, `missing_base`, `deleted`, `untracked`,
`unsupported` or `too_large`. Only `--diff` includes the patch. A preview never
saves merge bases.

Baselines contain the registry source after transforms, which may be private.
They live in the project's user cache, separately from HTTP responses, until
you clear the cache. Local edits and merged copies stay out of these entries.
The lockfile contains only hashes for file contents.

### Select a subset

```bash
npx regpick update button
npx regpick update button dialog --diff
npx regpick update --registry ui --check --json
npx regpick update --exclude legacy-button --yes
```

Names, `--registry` and `--exclude` skip the interactive component picker.
Combine these filters with any preview flag to see the same selection without
writing. Use `--yes` to approve package installation in unattended runs.
Regpick contacts only the registries needed for that selection. A registry
filter accepts a configured alias, a local path or the saved source URL.
When the same name is installed from multiple registries, specify
`--registry` to select one copy by name.

Updates include required registry dependencies, even through unchanged
components. To keep an installed dependency at its current version, pass
`--exclude name`. Repeat the flag or separate names with commas. Exclusions
apply to all matching names in scope. An excluded dependency must already
be installed from the required registry. Regpick checks the dependencies
of the version you keep. For example, an older `label` might depend on `text`,
while the new `text` depends on `label`. This combination would create a
cycle. Regpick stops before writing and shows the chain. Update both
components together to use the new dependency order.

Unknown names and unknown registries stop the command. A name cannot be both
selected and excluded. Use `--all` without positional component names.

Regpick reads compatible v1 and v2 lockfiles. The next successful change saves v3,
which identifies components by registry source and name. Two registries can supply
a component with the same name if they target separate files. The first entry keeps
its original key and subsequent entries can have a suffix such as `button#2`.

Older versions, including Regpick 0.22.0, could leave out registry
dependencies. After upgrading, review `update --diff`. The first update can
record these relationships even when the version and files are unchanged.
For example, `registry dependencies: not recorded -> none` means Regpick
checked the registry and found no required components. Files marked
`preserve` keep your local contents.

## Remove components

```bash
npx regpick remove button --dry-run
npx regpick remove button --registry ui --dry-run --json
npx regpick remove toolbar button
```

Start with a preview. Regpick reads the local lockfile and shows what would
happen to each path. You can remove a component when its registry is offline.
Pass `--registry` to distinguish copies of the same name. That flag loads the
project configuration to resolve aliases.

| Action | What happens when you confirm |
| --- | --- |
| `delete` | Delete a regular file whose content still matches the recorded hash. |
| `keep_modified` | Leave your local edits on disk. |
| `keep_unknown` | Leave a file that has no recorded hash. |
| `keep_skipped` | Leave a path you excluded during installation or update. |
| `keep_external` | Leave a path outside the project, even if external installs are enabled. |
| `keep_unsafe` | Leave a linked path, directory or Git metadata alone. |
| `missing` | The file is already absent. |

Confirmation removes the selected lock records, including tracking for files
you keep. Review your edits in version control before removing components.
The default answer is **No**. In scripts, specify names and pass `--yes` to
approve the plan. There is no flag to force deletion of modified files.

If `toolbar` still requires `button`, removing `button` alone fails. You can
name both components in one command. Regpick keeps unselected registry
dependencies, leaves installed packages alone and never removes directories.
If two components claim the same file, resolve the ownership problem before
retrying.

If a remaining component from the same registry has no recorded dependency
list, Regpick cannot tell whether it needs the files. It stops before deleting
anything and names the components to check. Review `update --diff`, then update
those components and preview removal again. In JSON, the names and sources
appear under `error.details.unverifiedComponents`. This check also applies
after a partial lockfile upgrade. Removing the entire group together needs
no registry access.

Removal uses the same [journal and recovery process](/architecture/) as
installation. If interrupted before the lockfile commit is recorded, the next
write command restores deleted files from private backups. A new file at the
same path stops restoration for review.

## Preview changes and inspect the project

```bash
npx regpick add ui button --dry-run
npx regpick update --diff
npx regpick update --check
npx regpick status
npx regpick doctor
```

Use `--dry-run` with `add` or `update` to see the file plan and new dependency
requests. Add `--diff` to compare current files with transformed registry content.
It implies `--dry-run`. A conflict in the preview remains unresolved until you
review the file. The patch can contain local source code, so review it before
sharing logs. Previews still run your configured registry and transform plugins.

In CI, `update --check` exits with code 0 when no updates are pending. It exits
with code 1 for pending changes or an error such as a failed registry request.

Use `status` for a local comparison against installed hashes. A modified file is
a normal part of customizing a component. Use `doctor` to check project state,
ownership, tracked files, missing or cyclic registry dependencies, package
declarations and interrupted operations. In JSON, a `dependency_cycle` issue
includes the registry source and the chain of component names.
The package check distinguishes missing declarations
from incompatible SemVer ranges in `package.json`. It does not inspect installed
versions in `node_modules`. Problems cause exit code 1. A warning about an
unverifiable package manager specification alone does not fail the check.
Neither command contacts the original registries or runs recovery.

For files inside the project, both commands work even when the configuration
is broken. If a tracked path leads outside the project, Regpick reads the
configuration to verify `install.allowOutsideProject`. This can execute a
JavaScript or TypeScript configuration file. Regpick skips loading the plugin
modules listed in `plugins` during these checks.

## Work offline

```bash
npx regpick validate ui --cache
npx regpick cache list --json
npx regpick add ui button --offline --yes
npx regpick update --registry ui --offline --check --json
npx regpick cache clean
```

Use `--cache` on `list`, `validate`, `add` or `update` to save HTTP responses
in a private, project-specific cache. Without a cache flag, Regpick fetches
the registry directly. To prepare for travel, run `validate --cache` with
the registry name while online. It requests all referenced files. A cached
`list` alone may lack the source files needed for installation.

Use `--offline` instead of `--cache` to read cached responses without HTTP
requests. Local registries still read their files from disk. An unavailable
or corrupt entry stops installation before any project writes. Regpick skips
package manager commands even with `--yes`. Run `doctor` to review missing
packages and install them with your package manager when back online.
Your configuration and plugins still run. Code using its own network client
is outside Regpick's HTTP controls.

Online cache reads respect the server's freshness policy and send `ETag`
or `Last-Modified` validators when available. Network failures are reported.
Offline mode can read an older copy unless the server requires revalidation.
Responses marked `no-store`, redirects and unsupported variants are not cached.
Regpick rejects partial responses and checks JSON syntax before caching a
manifest. A failed request never silently switches to an older copy online.
Use a regular online check before publishing a registry or reporting its latest version.

`cache list` shows hashed entry names, byte counts and modification times.
The files contain registry data, potentially including private source code.
The default location is under the user's cache directory. Set
`REGPICK_CACHE_DIR` to an absolute directory to choose a different parent.
Both commands use the project selected with `--cwd`. Run `cache clean` to
review and confirm cleanup, or `cache clean --yes` for unattended cleanup.
Cleanup removes HTTP entries and saved merge bases for this project.
Other projects and unrelated files are left alone.

## Read JSON in scripts

```bash
npx regpick list ui --json
npx regpick validate ui --json
npx regpick cache list --json
npx regpick status --json
npx regpick doctor --json
npx regpick update --check --json
npx regpick add ui button --dry-run --json
npx regpick remove button --dry-run --json
```

Each command writes one JSON object with `schemaVersion: 1` and a `status` to
standard output. Read that object even when the exit code is 1. Keep standard
error separate from standard output. JSON mode skips prompts, so specify a
registry for `list` unless one is configured, and provide names or `--all` for
`add`. For `add`, `update` and `remove`, JSON requires a preview flag.

The npm package includes a JSON Schema (draft 2020-12) for version 1. Use
the schema from the same package version as the CLI. This example uses Ajv 8
in a Node.js script that reads one command's standard output from a pipe.

```js
const { readFileSync } = require("node:fs");
const { Ajv2020 } = require("ajv/dist/2020");
const schema = require("regpick/regpick.result.schema.json");
const validate = new Ajv2020().compile(schema);
const result = JSON.parse(readFileSync(0, "utf8"));
if (!validate(result)) throw new Error(JSON.stringify(validate.errors));
if (result.status === "error") console.error(result.error.code, result.error.message);
```

In TypeScript, import `RegpickResult` as a type. Narrow the union with
`status` and `command` after validating the received data.

```ts
import type { RegpickResult } from "regpick";

function pendingComponents(result: RegpickResult) {
  if (result.status === "error") throw new Error(result.error.message);
  if (result.status !== "updates_available") return [];
  return result.components.map((item) => item.name);
}
```

| Command | Status | Exit code |
| --- | --- | --- |
| `list` | `ok` | 0 |
| `cache list` | `ok` | 0 |
| [`validate`](/registry_format/#validate-before-publishing) | `ok` or `issues_found` | 0 or 1 respectively |
| `status` | `ok` or `issues_found` | 0 |
| `doctor` | `ok` or `issues_found` | 0 or 1 respectively |
| `add --dry-run` | `preview` | 0 |
| `remove --dry-run` | `preview` | 0 |
| `update --dry-run` | `up_to_date` or `updates_available` | 0 |
| `update --check` | `up_to_date` or `updates_available` | 0 or 1 respectively |
| Any failed command | `error` | 1 |

Use `components` for the items returned by a command. Local inspections include
each file's path and status, an `issues` array with diagnostic codes and a
`warnings` array for unverifiable declarations. A removal preview lists each
path and action under `components[].files`. An add or update preview includes
`currentVersion`, `availableVersion`, counts under `files`, the action for each
path in `files.details`, and the proposed `packages`. Only `--diff` requests patch
text. A `null` patch means the comparison exceeded its time limit.

When registry dependencies change or are recorded for the first time,
`components[].registryDependencies` contains `current` and `planned`.
A `null` current list means there was no recorded list. An empty array
means the component requires no other registry components.

For example, a check can return the following object with exit code 1.

```json
{
  "schemaVersion": 1,
  "command": "update",
  "status": "updates_available",
  "components": [{
    "name": "button",
    "source": "registry.json",
    "currentVersion": "1.0.0",
    "availableVersion": "1.1.0",
    "files": {
      "created": 0,
      "modified": 0,
      "conflicts": 1,
      "details": [{ "action": "conflict", "path": "button.ts" }]
    }
  }],
  "skipped": [],
  "packages": { "dependencies": [], "devDependencies": [] },
  "warnings": []
}
```

On failure, read `error.code` and `error.message`. A package conflict during
planning also includes `error.details.conflicts` with the project declaration
and each component's requirement. A blocked removal lists the remaining users
of each component in `error.details.dependents`. Use the codes and structured
fields when branching in a script. Human-readable messages can change.

## Plan from Node.js

Install `regpick` as a project dependency. In a Node.js ES module, create a
client for the directory that holds your project. This example checks whether
updating a component would conflict with any local files.

```ts
import { createRegpick } from "regpick";

const regpick = createRegpick({ cwd: process.cwd() });
const result = await regpick.planUpdate({ registry: "ui", components: ["button"] });
if (result.status === "error") throw new Error(result.error.message);
for (const component of result.components) {
  for (const file of component.files.details) {
    if (file.action === "conflict") console.log(component.name, file.path);
  }
}
```

All methods return promises with the [JSON result format](#read-json-in-scripts).
TypeScript narrows each result to the corresponding command or a `RegpickFailure`.
Check `status === "error"` first. Findings such as `issues_found` and
`updates_available` are successful queries with details for review.

| Method | Use |
| --- | --- |
| `list(registry?)` | List a registry or the first configured source. |
| `validate(registry)` | Check the manifest, source files and dependency graph. |
| `status()` | Inspect tracked files and report local modifications. |
| `doctor()` | Diagnose missing files, package conflicts and pending operations. |
| `plan({ registry, components })` | Preview an addition, including required components and packages. |
| `planUpdate(options?)` | Preview all updates or filter with `registry`, `components` and `exclude`. |
| `planRemoval({ components, registry? })` | Check dependents and preview which files would be kept or deleted. |

Use arrays of names for `components` and `exclude`. Supply at least one name
when passing `components`. On additions and updates, `diff: true` includes
patch text that may contain private code. Use `overwrite: true` to preview
replacements. Updates also support `merge: true` to try
[saved merge bases](#merge-local-edits). Choose only one of these two policies.

`createRegpick({ cwd, offline, signal })` accepts three optional settings.
It resolves `cwd` once, defaulting to the current working directory. Configuration
discovery includes parent directories, as in the CLI. Use `offline: true` to
restrict built-in adapters to local files and [existing cache entries](#work-offline).
Pass an `AbortSignal` to cancel pending and future queries on that client.
Cancelled queries return an error with code `UserCancelled`. Invalid client
options throw a `TypeError` on construction. Invalid queries return `ValidationError`.

The client never prompts, installs packages, applies a plan, writes cache
entries or recovers a journal. It leaves the host process's working directory,
exit code and signal handlers alone. Only use it with trusted projects.
Configuration scripts and plugins run in the calling process and can perform
their own I/O, including network requests.

## Pack a directory

```bash
npx regpick pack ./src/components/ui
```

This command reads the `.ts` and `.tsx` files directly inside the directory and
writes `registry.json` alongside them. You can provide an output file as a second
argument. Regpick creates its parent directory and calculates file references relative
to it. Use `--force` to replace an existing manifest. Review the dependency list before
distributing the manifest and its referenced files.
