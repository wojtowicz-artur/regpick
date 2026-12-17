---
title: Commands
description: Find the Regpick command you need, preview changes and check what each flag does.
---

:::caution[Use Regpick 0.89.0 for previews]
[Install it locally](/getting-started/) first. Version 0.22.0 can ignore `--dry-run` and `--diff` and still write files.
:::

Run `npx regpick --version` to check your local installation. Use `npx regpick track --help` or `npx regpick update --help` for command-specific examples. The [shadcn guide](/preview/) covers tracking, portable originals, approved plans and release candidates.

Run `npx regpick help start` to pick a workflow. For a single command, `npx regpick help update` shows the same options as `npx regpick update --help`.

### Start in a terminal

- `npx regpick demo` runs an offline walkthrough in a temporary project. Its automatic approvals apply only to the sample. Run it without flags.
- `npx regpick` opens a menu. A local `regpick.lock.json` adds project checks and an update preview. A local `registry.json` adds validation and a shortcut in the source picker.
- `npx regpick update` [guides you through updates](/commands_stories/#review-updates-interactively) and shows planned file changes before you approve them.
- `npx regpick track` [finds existing shadcn files](/preview/#track-interactively) or accepts a registry and component names. Review the working files and choose a Git revision if needed.
- `npx regpick add` asks for a local path, URL, configured alias or shadcn component. With shadcn, prepare `components.json` first. `regpick init` creates only the optional Regpick configuration.
- Choose preview to see a diff. To install, run the picker again and choose whether to save private originals. The picker also offers portable copies in `.regpick/bases` for your team.

The new menus require both terminal input and output and are disabled with `CI=true`. With piped output, bare `regpick` prints help. For automation, pass explicit sources, names and flags.

### Enable shell completion

Use shell completion for the `regpick` command.
Generate the script with a trusted installation. Load it in the current
shell to try it without editing your startup files.

**Bash**

```bash
source <(regpick completion bash)
```

**Zsh**

Run `autoload -Uz compinit && compinit` once if your shell has not already
initialized completion. Then load the script.

```zsh
source <(regpick completion zsh)
```

If you installed Regpick in a project, you can use
`./node_modules/.bin/regpick` in place of `regpick` when generating the script.
The script registers the `regpick` command. It leaves the completion settings
for `npx` and other package runners untouched.

Try pressing Tab after `regpick preview update --mer` or
`regpick create plugin team --type res`. You can also complete configuration
keys, common values and local paths. Tab uses the generated script and your
shell's file completion. It does not run Regpick, load project configuration
or contact a registry. Regenerate saved scripts after upgrading.

For a typo such as `regpick udpate`, the CLI suggests `regpick update` when
there is one clear match. The original command exits with an error and
nothing is applied.

### Preview a change

From 0.58.0, place `preview` before the command to run it with `--dry-run`. Pick one example for your project.

```bash
npx regpick preview add ./registry.json button
npx regpick preview track @shadcn/button
npx regpick preview update --merge --diff
npx regpick preview remove button --json
```

The same selection rules, JSON output and exit codes apply. Even with `--yes`, a preview cannot approve a write. To apply a reviewed change, remove the prefix and any preview flags such as `--diff`. Use `--expect-plan` only when applying an update.

Pass nonempty component names and paths. In shell scripts, omit an optional
argument when its variable is empty. A quoted empty string is still an argument.
Both `update` and `conflicts update` reject a component named in the selection
and in `--exclude`.

## Command reference

Run `npx regpick` in a terminal to open the menu. For a first run in a disposable project, use `npx regpick demo`. For an installed project, start with the [update checklist](/how_to/#review-an-update-in-an-existing-project).

| Command | What it does |
| --- | --- |
| [`help`](#start-in-a-terminal) | Run `help start` or `help <command>` for supported options. |
| [`demo`](#start-in-a-terminal) | Run the offline example in a temporary project. |
| [`completion`](#enable-shell-completion) | Print a Bash or Zsh completion script. |
| [`create`](#create-a-registry-or-plugin) | Scaffold a registry, source, transform or resource plugin. |
| [`config`](#manage-project-settings) | Inspect settings and edit local overrides. |
| [`registry`](#manage-project-settings) | Manage aliases for registries. |
| [`preview`](#preview-a-change) | Inspect an add, track, update or removal without applying it. |
| [`conflicts`](#review-resource-conflicts) | Find file, CSS, JSON and package conflicts for add or update. |
| [`review`](#review-several-applications) | Check one candidate across applications or CI reports. |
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

Recovery stops on local edits, directories, links outside the project or unreadable state. Inspect the journal and back up your edits before retrying. Follow the [recovery checklist](/how_to/#recover-after-an-interrupted-write) before moving files or retrying.

If package installation failed after the files and lockfile were saved, both stay in place. Check your package manager and run `npx regpick doctor`.

</details>

## Review several applications

[Create a project roster](/preview/#compare-candidate-readiness) for trusted local checkouts or version 4 summaries from CI. Check one unpublished release across all of them.

```bash
npx regpick review projects.json --candidate release.json --check --max-rows 10
```

| Decision | What to do next |
| --- | --- |
| `current` | No change is pending. Run the application tests separately. |
| `ready` | Inspect the proposed changes in the application before approval. |
| `blocked` | Resolve the reported conflict, compiler failure or version mismatch. |
| `incomplete` | Obtain missing checks or regenerate the report against this candidate. |

`review` leaves the applications unchanged. Local checks can execute trusted project configuration, plugins and TypeScript. Use [version 4 summaries](/preview/#compare-candidate-readiness) for CI jobs without checkout access.

The Markdown limit affects only the display. Use `--format json` without `--max-rows` for all decisions. With `--check`, blocked or incomplete reviews exit 2.

Missing or invalid CI summaries produce a diagnostic on stderr with the row number in the roster, starting at 1. Check paths relative to the roster and regenerate invalid summaries with `summarizeReadiness`. Keep stderr separate when saving the JSON report.

## Check for updates

`update --check` returns 1 for a pending update, including a clean merge. Read the file actions to distinguish a proposal from a conflict. With `--json`, `scope.components` and `scope.registries` count the components and registries compared, including selected dependencies. Each shadcn namespace counts separately. An empty selection gives no coverage.

Run `npx regpick doctor` to check the local project even when the registry has no changes. Add [`--bases`](/preview/#check-merge-bases-in-another-checkout) to see which originals are available in this checkout and in Git HEAD. The [CI examples](https://github.com/akariworks-dev/regpick/tree/v0.89.0/examples/ci) require both checks. For an unpublished candidate, [compare external revisions](/preview/#compare-external-revisions) even when every project is current.

<details>
<summary>Explain the origin of an update</summary>

Run this read-only command from the project directory with Regpick 0.45.0 or later.

```bash frame=none wrap
npx regpick update --explain
```

The preview labels each checked component as current or pending and lists its registry adapter, plugin versions and API versions. A file transform reports whether it changed its input. A resource plugin lists the JSON pointers and CSS variables it resolved. A target can already be current. Check the planned actions below the explanation to see which files would change.

The explanation uses shadcn namespaces or short registry identifiers. Treat the output as local project information. Add `--diff` for patches or `--check` to exit with code 1 on pending updates. Use `update --explain --json` to include `provenance` in JSON. The field can include private source locations for current components too. Ordinary JSON previews omit it so existing 0.44.0 validators can still read results for the same features. Use the schema bundled with your build when requesting explanations or using `@theme`.

Even with `--yes`, this command only previews the update. Omit all preview flags, including `--explain`, when applying a reviewed plan with `--expect-plan`.

</details>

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

### Review updates interactively

Run `npx regpick update` without arguments in a terminal outside CI. You can also choose **Review and apply updates** in the project menu. For a read-only report, choose **Preview updates and merges** or run `npx regpick preview update --merge --diff`.

1. Check how many components have updates. Regpick tries independent merges in memory and counts remaining file conflicts. A missing original prevents a three-way merge. Run `npx regpick doctor --bases` to investigate.
2. Select components with Space and press Enter. Regpick includes their required dependencies. Resolve file conflicts, then review conflicting CSS variables and JSON properties individually.
3. Check the selected components and paths. Choose **Show planned file diffs** to compare your files with the proposed writes, including the result of each automatic merge. You can cancel even after resolving conflicts.
4. Choose whether to apply the update. If you save private originals, Regpick caches incoming registry content for files it writes after a successful update. Portable components keep their project originals. Package installation requires separate approval.

Passing names or flags keeps the explicit command behavior. For example, `npx regpick update button` can write files immediately. Add `--merge --diff` to preview a merge first.

### Review shared values

Since 0.65.0, the guided update shows the file, owners and either a selector and variable such as `:root --radius` or a JSON pointer such as `/theme/radius`. Compare the local and proposed values before choosing.

- **Keep local value** leaves the member unmanaged for all owners. Removing the last owner leaves it in place. You can also keep a missing member absent.
- **Accept registry value** writes and manages just this member. Replacing a CSS declaration removes any local `!important`. Regpick cannot replace a JSON object or array with a scalar or create a missing parent object.
- **Skip component** also skips updates that depend on it. Regpick checks shared values again for the remaining selection.
- **Cancel update** leaves the project unchanged. Shared document edits need confirmation before the final update approval.

Owners that require different values must agree before the update can proceed. Check whether a shared owner was left out of the selection. For incompatible packages, compare the project declaration and each component’s requirement. Select compatible releases or omit the affected components. Regpick does not force a new version.

Explicit commands, CI and `--overwrite` cannot resolve shared value conflicts. Use `regpick conflicts update --merge --json` for a report without local values.

### Review conflicting files

When both copies changed, choose what happens before Regpick writes any files or installs packages.

| Choice | Effect |
| --- | --- |
| Show diff | Compare your current file with the incoming content after transforms, then return to the menu. |
| Keep local changes | Preserve your edits or deletion. For tracked files, the new registry hash becomes the baseline for future updates. |
| Accept registry version | Replace or restore this file only. |
| Review several files (since 0.54.0) | Select unresolved paths across components. Inspect their diffs together and keep or replace the selection. Replacing local edits requires confirmation. Return to individual review with an empty selection. |
| Skip component | Leave its installed version untouched. Skip updates that require it and drop dependencies no longer needed by the selection. |
| Abort | Cancel the entire update, including choices already made. |

A new target you keep stays untracked. Use `add --overwrite` to track it later. Tracked edits still show as modified in `status`. Regpick asks again when the registry file changes.

In scripts, select names or use `--all` or `--yes`. Use `--yes` to approve new packages. Unresolved file conflicts block the update unless you explicitly pass `--overwrite`, which replaces local file changes. Missing components and unreachable registries stop the update before writes.

### Merge local edits

Already edited the file? Check `npx regpick update button --diff` first. To merge changes automatically, Regpick needs a copy of the original.

- **Interactive install** — `npx regpick add ./demo.json button` saves private originals for files it writes. If the cache is unavailable, the installation finishes with a warning. Check `npx regpick doctor --bases` before editing. To opt out, pass `--no-save-base`. Existing portable components keep using the project’s shared originals.
- **Required storage** — `--save-base` requires originals before installation. Use it with `--yes` or in CI, where automatic private copies are disabled. Use `--portable` to share originals with the team. Neither option combines with `--no-save-base`.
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

Saved originals contain registry code after transforms, which may be private. Regpick stores them separately from HTTP responses in the project’s user cache. Explicit `--save-base` also covers unchanged selected files and required dependencies. Skipped items stay excluded. Previews never save originals. Local edits stay out of the cache. The lockfile records hashes.

</details>

### Select a subset

| To preview | Run |
| --- | --- |
| Two components | `npx regpick update button card --diff` |
| One registry | `npx regpick update --registry ./demo.json --check` |
| Everything except one component | `npx regpick update --exclude button --diff` |

Names, `--registry` and `--exclude` skip the picker. Use a registry alias, path or saved URL to distinguish components with the same name. Only selected registries are contacted. Unknown names or sources stop the command. Don’t combine names with `--all` or select and exclude the same name.

Updates include required components, even through unchanged ones. Repeat `--exclude` or separate names with commas to keep installed versions. Exclusions apply to every matching name in scope. To exclude a dependency, you must already have it installed from that registry. If keeping it would create a cycle, Regpick shows the chain and stops. Update the affected components together.

### Verify a dependency kept by an exclusion

In Regpick 0.89.0, a changed component can use an installed dependency only if Regpick can follow its recorded requirements. An explicit `registryDependencies: []` confirms that the component needs no other registry items. An omitted list leaves that question open, even in a v5 lockfile.

Suppose `button` needs `label`, and the installed `label` needs `text`. You want to keep your current `label`. If the lockfile has no dependency list for `text`, the first preview below stops before writing anything.

```bash frame=none wrap
npx regpick update button --exclude label --diff
npx regpick update text --diff
```

Review the second plan for changes to local files and dependencies. If acceptable, apply it with `npx regpick update text --expect-plan <plan-id> --yes`. Repeat the first preview and review its new plan ID. If several registries provide the same name, use the same `--registry` selection throughout. An unrelated component can still be updated independently.

In JSON previews, inspect `error.details.unverifiedComponents`. A named source identifies the record to review. A null source means Regpick cannot identify the registry. Run `npx regpick doctor --json` and look for `missing_source`. Restore the original ownership record from a verified checkpoint before continuing. Selecting another registry cannot establish who owns the existing files. Never fill in an empty dependency list just to bypass this check.

### Older lockfiles and duplicate names

The development build [requires a v5 lockfile](/roadmap/#check-the-lockfile-before-upgrading) for existing projects. Components with the same name from different registries need separate target files. The first entry keeps its key. Later ones may use a suffix like `button#2`.

In Regpick 0.89.0, two entries for the same component in the same registry stop planning. For example, `button` and `button#2` conflict if both name `button` and point to `ui.json` and `./ui.json`. Regpick resolves local paths from the project directory and compares URL strings exactly. The development build requires an explicit component `name` in every v5 entry. A storage key such as `button#2` may include a suffix. If the name is missing, preserve the project files and recover the original record from a trusted checkpoint.

If you see `Duplicate component identity`, save a copy of the project and compare both keys with a known good commit. Check the registry, tracked paths and shared CSS or JSON claims before repairing a merge. The suffix alone cannot tell you which record to keep. Run `regpick status` and `regpick update --diff` after the repair.

The first update may record missing dependency information even when files haven’t changed. `registry dependencies: not recorded -> none` means the registry has no required components. Files marked `preserve` keep your edits.

### Check proposed TypeScript changes

Regpick 0.47.0 and later can check changes directly. For earlier releases, use the [standalone CI script](https://github.com/akariworks-dev/regpick/tree/v0.89.0/examples/ci#check-proposed-typescript-in-memory).

```bash frame=none wrap
npx regpick add ./catalog button --typecheck
npx regpick update --merge --typecheck --tsconfig tsconfig.app.json --json
```

Use this option only in trusted projects. It loads the project's installed TypeScript and checks existing callers against the planned files in memory, including merged edits. It always previews, even with `--yes`. The default is `tsconfig.json`. Choose one project-relative config without project references.

Read `typecheck.status` in JSON. Both `failed` (compiler diagnostics) and `incomplete` (for example, conflicts or pending package installs) exit 1. A clean check reports `passed`. When tracked components are already current, `no_changes` means compilation was skipped. Use the result schema shipped with 0.89.0 for these previews. Existing errors count. CSS is ignored. Run the application build and tests separately.

## Shared CSS variables

:::caution[Use Regpick 0.39.0 or later for shared variables]
Use the same release across the team and in CI. Check the [lockfile format](/roadmap/#review-the-lockfile-diff) and remaining owners after releasing CSS or [JSON claims](/registry_format/#shared-json-properties).
:::

Suppose `@acme/button` and `@acme/card` both include this field in their built shadcn items.

```json
{
  "cssVars": {
    "light": { "radius": "8px" },
    "dark": { "radius": "10px" }
  }
}
```

Set `tailwind.css` in the project's `components.json` to a relative path such as `src/globals.css`. The UTF-8 stylesheet must already contain a single rule for each requested mode. Put each rule at the top level or use a [base layer](#base-layers-and-conflict-locations) with Regpick 0.51.0 or later. For example, start with the following blocks.

```css
:root {
  --spacing: 4px;
}

.dark {
}
```

```bash frame=none wrap
npx regpick add @acme/button @acme/card --diff
npx regpick add @acme/button @acme/card
npx regpick update --registry @acme --diff --json
npx regpick remove @acme/button --dry-run
```

The first preview shows one `--radius` declaration per selector. After installation, removing the button alone leaves both declarations for the card. If the registry changes the shared value, update all affected owners together. A component excluded from the update still has to work with the result.

The CLI JSON preview and the project API's `view` expose an optional `cssVariables` array. Each entry identifies the path, selector, name, action and remaining owners. With `--diff`, an add or update preview also shows the affected declarations. The approval digest covers the complete stylesheet, so an unrelated edit requires a fresh plan.

| Action | Meaning |
| --- | --- |
| `create`, `replace`, `delete` | Edit one declaration. All edits to the same stylesheet share a write and backup. |
| `share`, `release`, `preserve` | Change or retain the set of consumers without changing the declaration. |
| `keep_existing` | Leave a matching project declaration outside Regpick's control. |
| `keep_modified` | Keep a local edit or deletion. Inspect changes with `status` or `doctor`. |

`track` requires matching declarations in the working tree, including when you supply a Git commit for component files. It never writes CSS. If an incoming revision conflicts with a local value, both `--overwrite` and `--merge` stop. Review the declaration manually. A final removal only deletes a declaration created by Regpick whose text still matches the recorded value and formatting.

The adapter accepts simple names without the leading `--` and a restricted set of values such as `8px`, `var(--space)` and `oklch(0.7 0.1 120 / 50%)`. It rejects URLs, injected declarations, duplicate or unsupported target blocks, linked stylesheets and files already owned as a whole. It does not interpret arbitrary `css` rules, theme items or CSS in native registry manifests.

### Base layers and conflict locations

Regpick 0.51.0 and later also recognize a standalone `:root` or `.dark` directly inside a top-level `@layer base`. Upgrade all consumers and CI together before using layered targets. Use the same `cssVars.light` and `cssVars.dark` maps with this stylesheet.

```css
@layer base {
  :root {
    --spacing: 4px;
  }
  .dark {}
}
```

Each requested selector must have a single target across the entire stylesheet. A second target in another layer, a selector list, a conditional wrapper or a nested layer stops the plan. Regpick leaves unrelated rules and comments in place.

Regpick checks the configured stylesheet without following `@import`. If the file only imports your tokens, review which stylesheet should own the declarations before changing the configuration. A list such as `:root, [data-theme="brand"]` would apply a change to both selectors. Use a standalone target only if that matches your intended scope. Regpick reports import line numbers for a missing block and flags grouped selectors without printing their contents.

If a local declaration blocks a change, check the file, line, column and requesting components in the error. A deleted declaration has no source coordinates. Run `regpick doctor` to see which tracked declarations differ, then compare the affected lines with the lockfile. Only reconcile a local override once you have reviewed its purpose. The CLI keeps `--overwrite` scoped to file conflicts.

`update --merge --diff` also summarizes file conflicts and groups the next steps by cause. For missing originals, start with `regpick doctor --bases`. Use `--check` to fail CI on pending updates. JSON consumers can continue to read `files.details[].mergeIssue`.

### Tailwind v4 theme tokens

Use [Regpick 0.45.0](/changelog/#regpick-0450) or later in every application and CI job before enabling this feature. Regpick 0.44.0 cannot read claims with the new selector or color functions. The lockfile version still follows the types of managed resources.

With `tailwind.config` set to `""` in `components.json`, a shadcn item can include the following map alongside its light and dark tokens.

```json
{ "cssVars": { "theme": { "color-card": "var(--card)", "radius-card": "8px" } } }
```

Use exactly one top-level `@theme` block in the configured stylesheet. Regpick preserves the block mode and uses `@theme` in previews and the lockfile. A native resource plugin can also target `selector: "@theme"` in an allowed stylesheet. Values can use `light-dark()` and `color-mix()` within the restricted grammar.

| Block | Minimum Regpick version |
| --- | --- |
| `@theme`, `@theme inline` | 0.45.0 |
| `@theme static` | 0.51.0 |
| `@theme inline static`, `@theme static inline`, or any supported mode containing keyframes | 0.56.0 |

### Motion tokens

Upgrade all contributors and CI to 0.56.0 first. Older versions can reject
the new functions when reading tracked values. Define the animation in the
application stylesheet before installing the token.

```css
@theme inline static {
  @keyframes enter {
    from { opacity: 0 }
    to { opacity: 1 }
  }
}
```

A registry item can supply the duration and easing through theme tokens.

```json
{
  "cssVars": {
    "theme": {
      "animate-enter": "enter 250ms cubic-bezier(0.2, 0, 0, 1)",
      "ease-tick": "steps(4, jump-end)",
      "ease-ramp": "linear(0, 0.4 50%, 1)"
    }
  }
}
```

Preview with `regpick add @acme/card --diff`. The `animate-enter` utility
uses the local `enter` keyframes. Regpick preserves the frames, including
custom properties inside them, when updating or removing tokens. Editing
a frame after approving a plan invalidates the plan because the stylesheet
has changed. Run a fresh preview.

Keep keyframes directly inside the theme block. Other nested rules, repeated
modifiers and multiple theme blocks stop the plan. The value filter limits
allowed functions and nesting. Use your CSS build to validate the animation
syntax and references.

## Remove components

Check what would be deleted. Removal works offline with the local lockfile. Use `--registry` to distinguish copies of the same name.

```bash frame=none wrap
npx regpick remove button --dry-run
```

The terminal quotes paths that contain control characters. For example, a
line break appears as `\n` within the path. Use `--dry-run --json` to read
the original paths in a script.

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

For [shared CSS variables](#shared-css-variables), review the separate declaration actions above. Regpick removes the selected lock records, including tracking for files you keep. Packages, directories and unselected components stay. In scripts, name the components and pass `--yes`. Modified files stay on disk even then.

<details>
<summary>Blocked or interrupted removal</summary>

If `toolbar` requires `button`, remove both in one command or keep the button. Resolve shared file ownership first.

Missing dependency records in the same registry can block removal after an upgrade. Review `update --diff`, update the components named in the error and preview removal again. In JSON, check `error.details.unverifiedComponents`. Removing the entire group together needs no registry access when its owners are known. A [missing source](#verify-a-dependency-kept-by-an-exclusion) blocks removal of that name even with an explicit registry filter.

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

## Create a registry or plugin

Run `npx regpick create` in a terminal outside CI or choose **Create a registry or plugin** from the main menu. Pick a template and name a new directory. Review the file list and confirm. The default answer is **No**.

| Project | Direct command | What to edit |
| --- | --- | --- |
| [Registry](/registry_format/#start-a-local-registry) | `regpick create registry team-ui` | `label.ts` and its entry in `registry.json` |
| [Source plugin](/configuration_reference/#create-a-plugin) | `regpick create plugin team-source --type source` | The inline manifest returned by `load` |
| Transform plugin | `regpick create plugin team-banner --type transform` | The TypeScript banner in `transform` |
| Resource plugin | `regpick create plugin team-tokens --type resource` | The CSS and JSON claims returned by `resolve` |

Use `--cwd` to select an existing parent directory. Use one name starting with a lowercase ASCII letter, followed by lowercase letters, digits or hyphens, up to 64 characters. Existing destinations, symbolic links, reserved names and nested paths are rejected.

In scripts, supply a complete command and use `--dry-run` to inspect the file list. Repeat with `--yes` to create the directory. A preview never writes, even with `--yes`. Creation uses local templates and leaves dependency installation to you.

```bash frame=none wrap
npx regpick create plugin team-tokens --type resource --dry-run
npx regpick create plugin team-tokens --type resource --yes
cd team-tokens
npm install
npm test
npm run preview
```

The generated private package pins the CLI version that created it. The preview shows the proposed installation of `label` without writing it. Run `npx regpick add demo label` inside the new directory to try the installation.

## Initialize a project

```bash frame=none wrap
npx regpick init
```

Creates a [config file](/configuration_reference/) in the project directory. If one exists, Regpick asks before replacing it. Redirected input or output keeps the existing file. Use `--yes` to keep it without prompting or `--force` to reset it to defaults.

If the local file changes while you review the prompt, inspect the changes and rerun `init`. Even `--force` requires an unambiguous local target. [Consolidate old config files](/configuration_reference/#migrate-configuration-files) before retrying.

## Manage project settings

Choose **Manage settings and registry aliases** in `npx regpick`, or use the following commands in a project containing [demo.json](/demo.json).

```bash frame=none wrap
npx regpick config show
npx regpick registry add ui ./demo.json --dry-run
npx regpick registry add ui ./demo.json
npx regpick registry list
npx regpick list ui
```

`registry list` shows aliases. `list ui` loads the registry and lists its components.
See [editable settings and file formats](/configuration_reference/#manage-settings-from-the-terminal) before changing an existing configuration.

## Work offline

While online, cache the registry and its source files. Use the same URL when you go offline.

```bash frame=none wrap
npx regpick validate https://akariworks.dev/regpick/demo.json --cache
npx regpick cache list --json
```

`--cache` also works with `list`, `add` and `update`. A cached list alone may lack source files. Without a cache flag Regpick fetches directly.

```bash frame=none wrap
npx regpick add https://akariworks.dev/regpick/demo.json button --offline
```

`--offline` uses cached responses or local files. Missing or corrupt entries stop the install before writes. Regpick skips package installation even with `--yes`. Run `doctor` when back online to find missing packages. Plugins and config scripts can still make their own network requests.

Run `npx regpick cache clean --http-only` to clear cached responses while keeping private merge originals. Use `npx regpick cache list` to see separate counts and byte totals for both groups.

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

Use `--json` for the commands in this table. [Conflict reports](#review-resource-conflicts) have their own fields. [Multi-project review](#review-several-applications) uses `--format json`. Both can exit 2 with `--check`.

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
| Failed request in the commands above | `error` | 1 |

Two checks can override the preview codes in the table.

- When `--typecheck` reports `failed` or `incomplete`, an add or update preview exits 1 even without `--check`. Inspect `typecheck.status` before treating the preview as ready.
- An update preview with `--candidate` exits 1 when `reason` is `no_components`. The result can still say `up_to_date`. An empty project provides no evidence about the candidate. The same check without a candidate exits 0.

In Node.js, `client.planUpdate()` returns the preview data. Choose your own policy for `updates_available`. The CLI prints the same JSON for `update --dry-run` and `update --check` with equivalent inputs, but only the latter exits 1 for pending updates.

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

## Plan a project operation

Use the experimental `openProject` API to prepare an operation for a reviewer.
Each row below is an independent example for a project with a configured `ui` registry.

| Operation | Example request to `project.plan()` | Effect of applying a ready plan |
| --- | --- | --- |
| Add | `{ kind: "add", registry: "ui", components: ["button"] }` | Install the selection and its required dependencies. |
| Update | `{ kind: "update", components: ["button"], merge: true }` | Reconcile local changes with the registry. Omit the selection to check all installed components. |
| Track | `{ kind: "track", registry: "ui", components: ["button"], from: "HEAD" }` | Store verified originals and tracking metadata. Preserve the working copy. |
| Remove | `{ kind: "remove", components: ["button"] }` | Drop the lock records and delete files and CSS declarations marked `delete`. Package declarations remain in place. |

Add, track and remove require explicit component names. Pass an optional
`registry` on removal to disambiguate a name. Removal checks dependents before
issuing a reference. Review `keep_modified`, `keep_skipped` and other retained
paths in the preview.

Track defaults to verifying the working tree. Use `from` to supply the original
installation commit and `portable: true` to store the originals in the project.
A `blocked` plan reports unverified evidence in `view.components` and has no
write reference. An already tracked selection returns `unchanged`. A moved
Git reference or an edited working file invalidates a ready tracking plan.

Add and update can return `needs_decision`. Keeping an unmanaged file leaves
it outside Regpick ownership. Declining every file of a new component drops
that component and dependencies that no other selected component needs.
A project configured to skip existing files applies that policy automatically.

## Review resource conflicts

### CLI and CI (since 0.53.0)

```bash
regpick conflicts add ./registry.json button card
regpick conflicts update --registry @team --exclude legacy --merge
regpick conflicts update button --check --json > conflicts.json
```

For an add, supply a registry and one or more names. For an update, omit names
to review all tracked components. Use `--registry` to select a source,
`--exclude` to retain installed components and `--merge` to try a three-way
merge in memory. Both commands accept `--cwd` and `--offline`.

| Outcome | Default exit | With `--check` |
| --- | --- | --- |
| Review completed without conflicts | 0 | 0 |
| Review found conflicts | 0 | 2 |
| Invalid request or review failed | 1 | 1 |

With `--json`, capture stdout even on a nonzero exit. A completed review has
`schemaVersion: 1`, `command: "conflicts"`, `operation`, `status: "reviewed"`,
`total`, `counts`, `conflicts` and `unverifiedPackages`. Each conflict has a
`kind` and a `reason`. CSS positions are included when available. Unverified
packages do not count toward the total. An error has `status: "error"`.
The CLI omits file contents, diffs, replay drafts and approval references.

A clean pending update and an empty selection can both return zero.
Use `update --dry-run --json` to check coverage or `update --check` to fail on
any pending change. The review leaves files and packages untouched. Review
again after resolving shared values or changing the selection.

### Shared conflict report types

Since 0.55.0, use `ConflictReport` for the common fields of a successful
CLI or Project API report. Check `status === "reviewed"` first. Validate
external JSON against the result schema before passing it to typed code.

```ts
import type { ConflictReport, ResourceKind } from "regpick";

function count(report: ConflictReport, kind: ResourceKind) {
  return report.counts[kind];
}
```

For CSS, JSON and package conflicts, `owners` lists the distinct, sorted
component keys in the proposed lockfile. Two registries can each supply
a component named `button`. Its keys might be `button` and `button#2`.
A new key is provisional until the plan is applied. Use file question IDs
for decisions. The shared type does not expose a draft or grant write access.

### Project API

In Regpick 0.52.0 and later, call `project.reviewConflicts` with an `add` or
`update` request to see file questions, protected CSS and JSON values and
package conflicts in a single report. The report covers the initial selection.
It lists unverified package names separately from blocking conflicts.

```ts
import { openProject } from "regpick";

const project = openProject();
const request = { kind: "update", merge: true } as const;
const report = await project.reviewConflicts(request);
if (report.status === "error") throw new Error(report.error.message);

console.table(report.conflicts);
console.log(report.counts, report.unverifiedPackages);

if (report.draft) {
  // Example policy for this review only. Preserve all listed local files.
  const ids = report.draft.questions.map((question) => question.id);
  const plan = await project.resolve(report.draft, [{ ids, choice: "local" }]);
  console.log(plan.status);
}
```

Only files accept answers. You can mix groups and single answers in one call.
Use each active ID once. For `skip-component`, answer one question per skipped
component and refresh the remaining questions. Reconcile conflicting document
values and package requirements in the project or registry and repeat the check.
Invalid documents and disallowed targets return errors.

Keep the draft private because it contains source identifiers. A review has
no write reference. If there are no file questions, call `project.plan(request)`
to run the remaining checks and inspect the proposed operation before approval.

## Resolve and apply an update

The experimental project API separates review from write access. Open the
reader in a trusted project and pass display options separately. Requesting
diffs can expose private code. Keep both patches and package arguments local.

```ts
import { openProject, type FileAnswer, type FileQuestion } from "regpick";

const project = openProject({ cwd: process.cwd() });

export async function review(choose: (file: FileQuestion) => Promise<FileAnswer["choice"]>) {
  let plan = await project.plan(
    { kind: "update", components: ["button"], merge: true },
    { diff: true },
  );
  while (plan.status === "needs_decision") {
    const file = plan.questions[0];
    const choice = await choose(file);
    plan = await project.resolve(plan, [{ id: file.id, choice }], { diff: true });
  }
  return plan;
}
```

Ask the reviewer to choose `local` to preserve the file, `registry` to use
the incoming content or `skip-component` to drop the component and recalculate
its dependents. Always show the questions from the latest draft. A skipped
component can remove other questions and package requests. Restart on `stale`,
stop on `error` and leave the project alone on `unchanged`.

For a `ready` result, review `plan.view` and `plan.execution` together.
Store the approved `plan.ref` in a trusted location. Its version, request,
answers and digest survive a JSON round trip. Keep references local to the
checkout because conflict identities include the physical file path.
A reviewed reference can be passed to a separate process.

```ts
import type { ProjectReference } from "regpick";
import { openWriter } from "regpick/write";

export function applyApproved(ref: ProjectReference) {
  return openWriter({ cwd: process.cwd() }).apply(ref, {
    project: true,
    packages: "deny",
  });
}
```

The same writer accepts ready references for all four operations. The
`--expect-plan` flag in the CLI remains specific to updates. A reference is
an equality check and contains no proof of who approved the operation.

Use the same project and offline settings for review and execution.
If packages are required, `"deny"` stops the entire operation before writing.
Use `"allow"` only after approving the commands. Offline plans defer package
installation. The writer locks the project and rebuilds the plan, ignoring
all presentation data. An altered digest or unresolved decision gives `stale`.
An unreadable input or invalid request can return `error`.

On `applied`, inspect `packages` for `installed`, `deferred` or `none`.
On `packages_failed`, the files and lockfile have already been committed.
Inspect the project and use [CLI recovery](/architecture/#recovery-limits)
before retrying a write. A pending journal produces `recovery_required`.
The SDK leaves that journal intact.

Use `project.previewCandidate({ registry: "@acme", candidate: "release.json" })`
for proposed releases. It returns a read-only update result without an applicable reference.

## Choose a review summary

In Regpick 0.89.0, choose the exporter by the decision your CI job needs to make. Summary versions are independent of CLI JSON `schemaVersion`.

| Goal | Export from each project | Collect in CI |
| --- | --- | --- |
| Display upstream changes | `summarizeUpdate(update)` · v1 | Read the outcome and counts for display only |
| Confirm all projects are current against a live registry | `summarizeProject(update, doctor)` · v2 | `evaluateRelease(rows)` |
| Confirm all projects are current against one candidate | `summarizeCandidate(update, doctor)` · v3 | `evaluateRelease(rows, candidateId)` |
| Decide whether candidate changes are ready for review | `summarizeReadiness(update, doctor)` · v4 | `evaluateReadiness(rows, candidateId)` |

For v4, collect the [required checks](/preview/#review-a-candidate) including types, plugin information and portable originals. A ready application may still need changes. Release evaluation requires every application to be current and pass doctor.

If a preview's `created`, `modified` or `conflicts` count disagrees with its file actions, Review reports `not_checked`. A duplicate TypeScript write path also prevents v4 from accepting a passing compiler check. A missing or unsupported `doctor.schemaVersion` leaves both the inspection and the portable originals unverified. Regenerate the preview and doctor output from the same checkout before retrying.

To migrate a collector, rerun the update and doctor checks against the same checkout and export fresh summaries. Keep the roster and expected candidate digest in trusted CI inputs. Include each expected project even if its job failed. A matching digest in a v1 or v2 report cannot establish which external revisions were checked. Use v3 even when the candidate has no external dependencies.

`reviewTable` uses the same rules as `evaluateRelease`. Incomplete older comparisons return `ok: false` and do not count as assessed. The Markdown table names the exporter version to use. Existing callers can still pass `requireDoctor` and `requireExternalRevisions`. Setting either to false cannot lower the minimum. Set `requireExternalRevisions: true` to require candidate evidence even when the roster has no candidate identifier.

## Check approved external revisions

Build the roster in a trusted CI collector. Include every expected application,
even when its job produced no summary. Attach the output of `summarizeCandidate`
to each successful job. Assign profiles in the collector to compare revisions
only within the same style and release channel.

```ts
import { evaluateRelease, renderMarkdown, type RevisionApproval } from "regpick/review";

export function checkStore(summary: unknown, candidateId: string, approval: RevisionApproval) {
  const report = evaluateRelease(
    [{ project: "store", owner: "Design", profile: "default/stable", summary }],
    candidateId,
    { approval },
  );
  return { passed: report.ok, findings: report.rows[0].approval, markdown: renderMarkdown(report) };
}
```

An approval contains `candidateId` and a list of `projects`. Each project has
its trusted `project`, optional `profile` and exact list of `entries` containing
`id` and `revision` SHA-256 digests. Review these independently for each
candidate. Never derive the expected values from the report being checked.
Use an empty list for an application with no external items. Omitting a project
from the approval fails that row. Extra approved projects outside the roster
and duplicate entries are configuration errors.

With an approval, even one project requires a matching v3 summary, a healthy
doctor result and exact external revisions. Changed, missing, unexpected and
retained items require review. The existing `reviewTable` helper accepts the
same options and returns the rendered table. Summaries contain counts and
candidate-specific digests. Keep each job bound to its intended component
selection because counts alone cannot prove which roots were inspected.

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
