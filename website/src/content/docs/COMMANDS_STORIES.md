---
title: Commands
description: Find the Regpick command you need, preview changes and check what each flag does.
---

:::caution[Use Regpick 0.38.0 for previews]
[Install it locally](/getting-started/) first. Version 0.22.0 can ignore `--dry-run` and `--diff` and still write files.
:::

Run `npx regpick --version` to check your local installation. Use `npx regpick track --help` or `npx regpick update --help` for command-specific examples. The [shadcn guide](/preview/) covers tracking, portable originals, approved plans and release candidates.

| Command | What it does |
| --- | --- |
| [`list`](#browse-a-registry) | Show what’s in a registry. |
| [`add`](#install-components) | Copy components into your project. |
| [`track`](/preview/#verify-the-original) | Verify and track existing files without reinstalling them. |
| [`update`](#check-for-updates) | Compare or apply registry changes. |
| [`remove`](#remove-components) | Untrack components and delete unchanged files. |
| [`status`](#preview-changes-and-inspect-the-project) | See which files you’ve edited. |
| [`doctor`](#preview-changes-and-inspect-the-project) | Find missing files and dependency problems. |
| [`init`](#initialize-a-project) | Create an optional config file. |
| [`cache`](#work-offline) | List or clear cached data. |
| [`validate`](/registry_format/#validate-before-publishing) | Check files and dependencies or [test a shadcn build](/registry_format/#check-a-shadcn-build). |
| [`pack`](#pack-a-directory) | Make a registry from TypeScript files or pack a checked shadcn candidate. |

## Browse a registry

Save <a href="/demo.json" download>demo.json</a> in your project and run this in the same folder.

```bash frame=none wrap
npx regpick list ./demo.json
```

You’ll see each component’s name and type. You can also pass a URL, a folder containing `registry.json` or a [configured alias](/configuration_reference/#example) like `ui`. With no source, Regpick uses the first configured registry or asks you to pick one. In scripts, specify the source if none is configured.

## Install components

Save <a href="/demo.json" download>demo.json</a> in your project to preview the [demo button](/#demo).

```bash frame=none wrap
npx regpick add ./demo.json button --dry-run
```

Install the button, or leave out `button` to choose in the terminal.

```bash frame=none wrap
npx regpick add ./demo.json button
```

Regpick copies the source and any required components, rewrites imports, runs transforms and records the result in `regpick.lock.json`. It installs npm packages you approve.

By default, you can skip or replace existing files one at a time or apply a choice to all remaining conflicts. With the default policy, **`add --yes` stops before writing files if it finds a conflict.** See [unattended installs](/how_to/#install-selected-components-in-ci) and [overwrite settings](/configuration_reference/#installation).

<details>
<summary>Skipped files and missing components</summary>

Skipping every file of a component drops dependencies only that component needs. Shared and explicitly selected dependencies stay. If another selection needs the skipped component, Regpick looks for an existing copy from the same registry. A missing dependency stops the install before any writes.

Preview a replacement with `npx regpick add ./demo.json button --overwrite --diff`.

</details>

<details>
<summary>Package versions and conflicts</summary>

Regpick checks `dependencies`, `devDependencies` and `optionalDependencies` in `package.json`. A declaration of `react@~18.3.0` satisfies a request for `react@^18`. For missing packages it combines compatible requests into one range. A runtime dependency takes priority over a dev dependency.

If components require incompatible versions, such as React 18 and 19, both preview and install stop. Check the declarations named in the error. Neither `--yes` nor `--overwrite` bypasses this check.

Updates recheck the selected components and their dependencies, including unchanged ones, even on code-only updates. Unrelated conflicts don’t block a selective update. Regpick offers only newly requested packages. Run `doctor` to find ones you skipped.

Regpick treats `react@` as `react`. Workspace specs, Git URLs and local paths pass through unchanged. It recognizes equivalent file declarations such as `file:./ui` and `"@org/ui": "file:ui"`. For Git, match the URL and revision or specify a package name. When Regpick can’t compare an existing declaration, it warns and keeps it. For competing sources of a missing package, choose one in `package.json` before retrying.

</details>

<details>
<summary>Interrupted installs</summary>

Regpick records pending writes in `.regpick-journal.json`. The next write command checks file hashes before removing new files or restoring overwritten ones from temporary backups. Keep your work in version control in case the OS clears those backups.

Recovery stops on local edits, directories, links outside the project or unreadable state. Inspect the journal and back up your edits before retrying. If an old journal lacks a checksum, move the affected file aside and compare copies after recovery.

If package installation failed after the files and lockfile were saved, both stay in place. Check your package manager and run `npx regpick doctor`.

</details>

## Check for updates

`update --check` returns 1 for a pending update, including a clean merge. Read the file actions to distinguish a proposal from a conflict. With `--json`, `scope.components` and `scope.registries` count the components and registries compared, including selected dependencies. Each shadcn namespace counts separately. An empty selection gives no coverage.

Run `npx regpick doctor` to check the local project even when the registry has no changes. The [CI examples](https://github.com/wojtowicz-artur/regpick/tree/v0.38.0/examples/ci) require both checks. For an unpublished candidate, [compare external revisions](/preview/#compare-external-revisions) even when every project is current.

See what would change without applying it. Leave out `button` to check everything.

```bash frame=none wrap
npx regpick update button --diff
```

To apply the update, run this in a terminal.

```bash frame=none wrap
npx regpick update button
```

Use [`--expect-plan`](/preview/#apply-a-reviewed-update) to apply a specific reviewed update. A changed input invalidates the plan. Use [`--candidate`](/preview/#review-a-candidate) with `--registry` and a preview flag to check an unpublished release. A candidate is read-only.

Regpick compares the installed hash, your copy and the incoming file after transforms. Edits and deletions survive updates to other files. Files skipped at install stay excluded until you use `add --overwrite`. If the registry drops a file, Regpick stops tracking it and leaves it on disk.

### Review conflicting files

When both copies changed, choose what happens before Regpick writes any files or installs packages.

| Choice | Effect |
| --- | --- |
| Show diff | Compare your current file with the incoming content after transforms, then return to the menu. |
| Keep local changes | Preserve your edits or deletion. For tracked files, the new registry hash becomes the baseline for future updates. |
| Accept registry version | Replace or restore this file only. |
| Skip component | Leave its installed version untouched. Skip updates that require it and drop dependencies no longer needed by the selection. |
| Abort | Cancel the entire update, including choices already made. |

A new target you keep stays untracked. Use `add --overwrite` to track it later. Tracked edits still show as modified in `status`. Regpick asks again when the registry file changes.

In scripts, select names or use `--all` or `--yes`. Use `--yes` to approve new packages. Unresolved conflicts block the update unless you explicitly pass `--overwrite`, which replaces local changes. Missing components and unreachable registries stop the update before writes.

### Merge local edits

Already edited the file? Check `npx regpick update button --diff` first. To merge changes automatically, Regpick needs a copy of the original.

- **New install** — use `npx regpick add ./demo.json button --save-base`.
- **Already installed** — run `npx regpick update button --check`. If it’s up to date, `npx regpick update button --save-base` saves the registry copy even if you edited yours. If updates are available, that command also applies them. Regpick can’t reconstruct the old original from a newer release.

Preview the merge.

```bash frame=none wrap
npx regpick update button --merge --diff
```

Apply it and save the new registry copy for next time.

```bash frame=none wrap
npx regpick update button --merge
```

Regpick combines independent line edits and keeps identical changes once. Run your tests. Your edits still appear as modified in `status`. Use `--merge` again on future updates. [Try it locally](/how_to/#try-a-local-update).

<details>
<summary>Merge conflicts and saved copies</summary>

Overlapping edits, ambiguous repeated lines, missing or corrupt originals, deleted or untracked files, binary data and oversized changes stay in conflict. Regpick writes no conflict markers. Resolve the file interactively or stop and edit it yourself. A conflict blocks unattended updates. `--merge` and `--overwrite` are mutually exclusive.

In JSON, `action: "merge"` counts as modified. A conflict can include `mergeIssue` with `overlap`, `missing_base`, `deleted`, `untracked`, `unsupported` or `too_large`. Only `--diff` includes patch text.

Saved originals contain registry code after transforms, which may be private. Regpick stores them separately from HTTP responses in the project’s user cache. It saves selected components and their required dependencies, including unchanged files, excluding skipped items. Previews never save originals. Local edits stay out of the cache. The lockfile records hashes.

</details>

### Select a subset

| To preview | Run |
| --- | --- |
| Two components | `npx regpick update button card --diff` |
| One registry | `npx regpick update --registry ./demo.json --check` |
| Everything except one component | `npx regpick update --exclude button --diff` |

Names, `--registry` and `--exclude` skip the picker. Use a registry alias, path or saved URL to distinguish components with the same name. Only selected registries are contacted. Unknown names or sources stop the command. Don’t combine names with `--all` or select and exclude the same name.

Updates include required components, even through unchanged ones. Repeat `--exclude` or separate names with commas to keep installed versions. Exclusions apply to every matching name in scope. To exclude a dependency, you must already have it installed from that registry. If keeping it would create a cycle, Regpick shows the chain and stops. Update the affected components together.

<details>
<summary>Older lockfiles and duplicate names</summary>

The next successful lockfile write [upgrades compatible v1 and v2 files to v3](/changelog/#upgrading-from-0220). Components with the same name from different registries need separate target files. The first entry keeps its key. Later ones may use a suffix like `button#2`.

The first update may record missing dependency information even when files haven’t changed. `registry dependencies: not recorded -> none` means the registry has no required components. Files marked `preserve` keep your edits.

</details>

## Remove components

Check what would be deleted. Removal works offline with the local lockfile. Use `--registry` to distinguish copies of the same name.

```bash frame=none wrap
npx regpick remove button --dry-run
```

To remove the component, run the command below and confirm. The default answer is **No**.

```bash frame=none wrap
npx regpick remove button
```

| Action | What happens when you confirm |
| --- | --- |
| `delete` | Delete a regular file whose content still matches the recorded hash. |
| `keep_modified` | Leave your local edits on disk. |
| `keep_unknown` | Leave a file that has no recorded hash. |
| `keep_skipped` | Leave a path you excluded during installation or update. |
| `keep_external` | Leave a path outside the project, even if external installs are enabled. |
| `keep_unsafe` | Leave a linked path, directory or Git metadata alone. |
| `missing` | The file is already absent. |

Regpick removes the selected lock records, including tracking for files you keep. Packages, directories and unselected components stay. In scripts, name the components and pass `--yes`. Modified files stay on disk even then.

<details>
<summary>Blocked or interrupted removal</summary>

If `toolbar` requires `button`, remove both in one command or keep the button. Resolve shared file ownership first.

Missing dependency records in the same registry can block removal after an upgrade. Review `update --diff`, update the components named in the error and preview removal again. In JSON, check `error.details.unverifiedComponents`. Removing the entire group together needs no registry access.

If removal stops before the lockfile commit, the next write command restores deleted files from [private backups](/architecture/#recovery-limits). A new file at the same path stops restoration for review.

</details>

## Preview changes and inspect the project

| Command | What to look for |
| --- | --- |
| `npx regpick add ./demo.json button --dry-run` | Planned files and packages. Also works with `update`. |
| `npx regpick update --diff` | Preview plus patches. These can contain private code. |
| `npx regpick update --check` | Exit 0 if current, 1 for pending changes or an error. |
| `npx regpick status` | Local changes since installation. Edited files normally show as modified. |
| `npx regpick doctor` | Missing files, ownership issues, dependency cycles, missing or incompatible package declarations and interrupted writes. |

Previews run configured registry and transform plugins. They leave conflicts for you to resolve.

`status` and `doctor` work locally without contacting registries or running recovery. For files inside the project, both work even with a broken config. External paths require checking `install.allowOutsideProject`, which may execute a JavaScript or TypeScript config. These checks skip listed plugin modules.

`doctor` checks `package.json` declarations. It skips `node_modules`. Problems return exit code 1. Unverifiable package specs alone only produce warnings. A JSON `dependency_cycle` issue includes the registry and the chain of names.

## Initialize a project

```bash frame=none wrap
npx regpick init
```

Creates a [config file](/configuration_reference/) in the project directory. If one exists, Regpick asks before replacing it. Redirected input or output keeps the existing file. Use `--yes` to keep it without prompting or `--force` to reset it to defaults.

## Work offline

While online, cache the registry and its source files. Use the same URL when you go offline.

```bash frame=none wrap
npx regpick validate https://regpick.vercel.app/demo.json --cache
npx regpick cache list --json
```

`--cache` also works with `list`, `add` and `update`. A cached list alone may lack source files. Without a cache flag Regpick fetches directly.

```bash frame=none wrap
npx regpick add https://regpick.vercel.app/demo.json button --offline
```

`--offline` uses cached responses or local files. Missing or corrupt entries stop the install before writes. Regpick skips package installation even with `--yes`. Run `doctor` when back online to find missing packages. Plugins and config scripts can still make their own network requests.

**`npx regpick cache clean` removes cached responses and private merge originals for this project.** It asks first unless you pass `--yes`. [Portable originals](/preview/#share-a-review) in `.regpick/bases/` stay in the project.

<details>
<summary>Cache location and freshness</summary>

`cache list` shows hashed names, sizes and modification times. Cached data may contain private source. Set `REGPICK_CACHE_DIR` to an absolute path to override the user cache directory. Both cache commands respect `--cwd`.

Online reads respect server freshness and use `ETag` or `Last-Modified` when available. Network failures surface as errors. Offline reads can use stale entries unless the server requires revalidation. Regpick skips redirects, unsupported variants and `no-store` responses, rejects partial responses and checks manifest JSON before caching.

</details>

## Read JSON in scripts

```bash frame=none wrap
npx regpick update --check --json
```

Read one JSON object from stdout even on exit code 1. Keep stderr separate. Check `status` and `command`. JSON mode skips prompts. Specify a registry for `list` unless configured. Select names or `--all` for `add`. The write commands `add`, `track`, `update` and `remove` require a preview flag in JSON mode.

| Command | Status | Exit code |
| --- | --- | --- |
| `list` | `ok` | 0 |
| `cache list` | `ok` | 0 |
| [`validate`](/registry_format/#validate-before-publishing) | `ok` or `issues_found` | 0 or 1 respectively |
| `status` | `ok` or `issues_found` | 0 |
| `doctor` | `ok` or `issues_found` | 0 or 1 respectively |
| `--version` | `version` | 0 |
| `add --dry-run` | `preview` | 0 |
| `track --dry-run` | `ready`, `already_tracked` or `unverified` | 1 for `unverified`, otherwise 0 |
| `remove --dry-run` | `preview` | 0 |
| `update --dry-run` | `up_to_date` or `updates_available` | 0 |
| `update --check` | `up_to_date` or `updates_available` | 0 or 1 respectively |
| Any failed command | `error` | 1 |

<details>
<summary>Validate the result in JavaScript or TypeScript</summary>

Use the schema bundled with your CLI version. This CommonJS example reads stdin and uses Ajv 8 with JSON Schema draft 2020-12.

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

</details>

<details>
<summary>Result fields, errors and an example response</summary>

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

</details>

## Plan from Node.js

Check whether updating the [demo button](/getting-started/) would conflict with local edits. Run this in a Node.js ES module from the project directory.

```ts
import { createRegpick } from "regpick";

const regpick = createRegpick({ cwd: process.cwd() });
const result = await regpick.planUpdate({ components: ["button"] });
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
| `validate(registry, options?)` | Check a registry and its dependency graph. With `format: "shadcn"`, pass a file for a schema check or a [build directory](/registry_format/#review-a-subset) to check individual installations. |
| `status()` | Inspect tracked files and report local modifications. |
| `doctor()` | Diagnose missing files, package conflicts and pending operations. |
| `plan({ registry, components })` | Preview an addition, including required components and packages. |
| `planTracking({ registry, components, from })` | Verify existing files against the optional installation commit. |
| `planUpdate(options?)` | Filter with `registry`, `components` and `exclude`. Use `candidate` with `registry` to preview a local release. |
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

For a directory produced by shadcn, [check the build](/registry_format/#check-a-shadcn-build) and pack the release for review.

```bash frame=none wrap
npx regpick validate public/r --format shadcn --registry @acme
npx regpick pack public/r release.json --format shadcn --registry @acme
```

Add the same `--select command,dialog` to both commands to limit the scope. Without a selection all items must pass. Check the digest in each [consumer preview](/preview/#review-a-candidate).

For a source directory containing TypeScript files, use the original command.

```bash frame=none wrap
npx regpick pack ./src/components/ui
```

Creates `registry.json` alongside the folder’s `.ts` and `.tsx` files. [Review the generated manifest](/registry_format/#the-pack-command) before sharing it.
