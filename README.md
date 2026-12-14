# regpick

[![npm version](https://img.shields.io/npm/v/regpick.svg)](https://www.npmjs.com/package/regpick)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Install source files from shadcn-compatible registries, customize them in your
project and review upstream changes before updating. Regpick works without a
configuration file.

## Documentation

[Documentation and guides](https://akariworks.dev/regpick/)

[Getting started](https://akariworks.dev/regpick/getting-started/) · [Changelog](https://akariworks.dev/regpick/changelog/)

## Quick Start

Use Node.js 22.13.0 or newer. Install the latest stable version in your project
and check that the CLI reports 0.62.0 or newer for the guided commands below.

```bash
npm install --save-dev --save-exact regpick@latest
npx regpick --version
npx regpick demo
```

The demo runs offline in a temporary directory after installation. It edits a
local greeting, merges a punctuation change, shows a conflict and checks that
removal preserves your edit. It cleans up the temporary project on completion.

Run `npx regpick` in a terminal to choose a task, or `npx regpick add` to
choose a registry. Preview is the first choice. Choose private originals for
local merges, portable originals for a team, or skip new private copies.
For shadcn, set up
`components.json` in your app first. Regpick's optional `init` creates
its own configuration.

Outside an interactive terminal or with `CI=true`, use `npx regpick help start`
and explicit commands. Scripts can keep their existing arguments and JSON output.

**Regpick 0.22.0 can ignore `--dry-run` and `--diff` and write files.**
Read the [upgrade notes](https://akariworks.dev/regpick/changelog/#upgrading-from-0220)
before updating an existing project.

Point Regpick at a local catalog or a registry URL.

```bash
npx regpick list ./catalog
npx regpick preview add ./catalog button --diff
npx regpick add ./catalog button --save-base
```

Replace `button` with a name from your registry. Run `npx regpick init` if
you want to configure aliases or output paths. The
[local walkthrough](website/src/content/docs/HOW_TO.md#try-a-local-update)
includes a complete registry, a local edit and an upstream update.

## What's new in 0.63.0

Run `npx regpick track` in a terminal to start tracking existing code.
With `components.json`, the picker suggests names from direct `.ts` and
`.tsx` files in the configured UI directory. Select only components from
the chosen registry. You can also enter a source and names manually.

Review file matches. For local edits, choose a suggested installation
commit or enter a revision. Regpick checks the selected group and its
dependencies against registry originals. If upstream has changed, you
may need a matching historical registry. Finish without writes or review
private or portable storage. Confirm to save verified originals and lock
records. Tracking leaves source files and package declarations unchanged.

Scripts still require explicit arguments. See `npx regpick help track`.

## What's new in 0.62.0

Interactive `regpick add ./catalog button` now saves private originals for
newly written files after installation. These copies contain transformed
registry code. Use `--no-save-base` to skip automatic copies. If the cache
is unavailable, installation still succeeds with a warning. Run
`regpick doctor --bases` before editing.

Scripts using `--yes`, CI, previews and the SDK keep their existing defaults.
Use `--save-base` to require private storage or `--portable` to share originals.
Continue updating with `--merge` to refresh them. Use `regpick cache list`
for size totals and `regpick cache clean --http-only` to keep originals.

## What's new in 0.60.0

Use the new named types when sharing options across calls.

```ts
import type { DoctorOptions, ProjectDisplayOptions, ValidationOptions } from "regpick";
import type { ResourceTestCase } from "regpick/plugin";
```

The existing method signatures still accept inline options. The
[architecture and API audit](website/src/content/docs/architecture.md#architecture-and-api-audit-for-0600)
covers dependency boundaries and the public declarations shipped in 0.59.0.
Run `npm run build` and `npm run --silent audit:api` in the repository to reproduce the comparison.

## What's new in 0.58.0

Use `regpick help start` to choose a workflow or `regpick help update` for
command-specific examples. Help works before you configure a project.

```bash
npx regpick preview add @shadcn/button
npx regpick preview track @shadcn/button
npx regpick preview update --merge --diff
npx regpick preview remove button
```

Choose the command that fits your project. The `preview` prefix is equivalent
to `--dry-run` and keeps the original command's JSON output and exit codes.
Existing scripts can keep using the flag. To apply a change after review,
omit both the prefix and any preview flags such as `--diff`.

## What's new in 0.56.0

Manage motion tokens alongside existing Tailwind v4 keyframes. Regpick
supports `@theme inline static` and `@theme static inline` as well as either
modifier alone. Use `cubic-bezier()`, `steps()` and `linear()` in token values.
The project owns the keyframes. Regpick edits only direct token declarations.
Upgrade all consumers and CI to 0.56.0 before using these functions in tracked
values. See the [motion token example](website/src/content/docs/COMMANDS_STORIES.md#motion-tokens).

## What's new in 0.52.0

Use [`project.reviewConflicts`](#experimental-project-api) to check files,
CSS variables, JSON properties and package requirements together before an
add or update. Reviewers can now apply one choice to several file questions
in a single call to `project.resolve`. Existing individual answers still work.

## What's new in 0.51.0

Manage [shared CSS variables](#shared-css-variables) in top-level `@layer base`
rules and Tailwind v4 tokens in `@theme static`. CSS conflicts identify the
location and requesting components. Run `regpick update --merge --diff` to
see file conflicts grouped by cause, or `regpick doctor --bases` to check
the originals before merging.

## What's new in 0.50.0

Evaluate every application with `evaluateReadiness` from `regpick/review`.
Use `renderReadinessMarkdown(report, { maxRows: 20 })` for a shorter CI table
that prioritizes blockers and missing evidence. The limit affects only the
display. Existing `reviewReadiness` calls still return the complete table.
See the [CI example](examples/ci/README.md#limit-the-ci-table).

## What's new in 0.49.0

Check [candidate readiness across applications](#compare-candidate-readiness-across-applications)
with `regpick/review`. Collect a version 4 summary from each trusted checkout.
Review merge conflicts, portable originals, compiler checks and shared plugin
versions together. Missing results stay visible. A ready decision still
requires a review of the diff and application tests before applying changes.

## What's new in 0.48.0

Check whether your teammates can recover the same [merge bases](#check-whether-a-teammate-can-recover-merge-bases)
after cloning. Run `doctor --bases` to compare portable originals and the
lockfile with Git HEAD. Use `track --bases` for a read-only, file-by-file
report on an existing installation. Use the bundled result schema for both.

## What's new in 0.47.0

Check the proposed TypeScript files and their callers before applying an
installation or a merged update. Try [`--typecheck`](#check-proposed-typescript-changes)
in a trusted project. Use the bundled result schema when requesting compiler
diagnostics. Existing previews omit this optional field.

## What's new in 0.46.0

Native `pack` now records imports between sibling components. Repack an
existing directory or add missing `registryDependencies` by hand. Both
`add` and `update` check local imports after transformations and merges.
See the [registry guide](website/src/content/docs/REGISTRY_FORMAT.md#import-checks-before-writing).

## What's new in 0.45.1

The npm package now identifies AKARI Works as the author and links to the
[Regpick documentation](https://akariworks.dev/regpick/). The CLI and API are unchanged.

## What's new in 0.45.0

Run `npx regpick update --explain --diff` to see which components are current,
which plugins ran and which edits are pending. Keep raw previews private.
[Compare plugin versions](examples/ci/README.md#compare-plugin-versions) across
projects or [test a plugin](examples/plugin-contracts.mjs) with fixtures.

Upgrade all contributors and CI before enabling Tailwind v4 theme tokens or
the new color functions. See the [upgrade notes](CHANGELOG.md#upgrading-from-0440-to-0450)
for schema compatibility and how to review a fresh plan.

### Resource definitions

A registry can declare one radius for a component. An application can use
[`defineResource`](examples/resource-plugin) to keep that radius in sync across
JSON and CSS. Regpick tracks shared values and preserves local edits.

Plugin API v2 is experimental. Only load trusted plugins. Upgrade every
consumer and CI job before adding `resources` to a registry. Versions through
0.43.0 can silently ignore this field.

### Compare external revisions

Two apps can check the same `@acme` release, pass `doctor` and both report
“up to date” while their registries serve different code for `@shared/icon`.
Regpick shows which external revisions each app checked. The
[CI example](examples/ci/README.md#compare-external-revisions) flags the
difference even if both copies have the same version.

```bash
npx regpick update --registry @acme --candidate ./release.json --merge --check
```

Match an item code from the review table to its name in the local output.
Check the configured registries and cached responses, then run the same
candidate again. Apps can select different components. Only shared items
are compared.

### Build a candidate with shadcn

A registry can build successfully while an individual component still imports
a file the installer never gets. Check the directory produced by shadcn, then
send the same candidate to each project that uses the registry.

```bash
npx shadcn@4.24.1 build --output public/r
npx regpick validate public/r --format shadcn --registry @acme
npx regpick pack public/r release.json --format shadcn --registry @acme
```

If `dialog` imports `button` without declaring it, Regpick identifies the
missing dependency and affected items such as `command`. Add `"@acme/button"`
to `dialog.registryDependencies` in the source registry and rebuild. Run
the [read-only review](#check-an-unpublished-registry-candidate) in each
consumer before publishing. See the [two-project example](examples/ci/README.md#build-one-candidate-for-two-projects).

You can also [track existing shadcn components](https://akariworks.dev/regpick/preview/).
Keep your lockfile and pin the same version in CI and locally. Versions before
0.36.0 may suggest unnecessary changes to files first tracked with 0.36.0.
Use `npx regpick` to run a local installation in the examples below.

### Before applying changes

- `add --yes` approves prompts and package installs. A conflicting
  local file stops the whole plan before any file is written. Inspect it with
  `add --diff`. Use `--overwrite` only after review. An explicit
  `install.overwritePolicy` of `"overwrite"` or `"skip"` still applies.
  In 0.34.0, `add --yes` can overwrite an existing file.
- An empty `status`, `doctor` or `update --check` explains that nothing is
  tracked. A successful empty check offers no coverage.

### Use a shadcn registry

In an existing TypeScript project, keep your `components.json` aliases and
`compilerOptions.paths`. Add a public registry or a local directory containing
the built JSON items.

```json
{
  "style": "new-york",
  "aliases": { "components": "@/components", "utils": "@/lib/utils" },
  "registries": { "@acme": "./public/r/{name}.json" }
}
```

```bash
regpick list @acme
regpick add @acme/card --diff
regpick add @acme/card --save-base
regpick update card --registry @acme --merge --check --diff --json
```

A named registry reads `registry.json` for listing and individual built items
for installation. Bare dependencies refer to `@shadcn`. A native manifest keeps
dependencies local. Use qualified names when registries share a component name.
Use `--offline` with local mirrors or previously cached responses.

Named registries support inline TSX, components, hooks, libraries, explicit
page/file targets and standalone CSS files. The adapter resolves common imports
and aliases. It stops on unsupported changes to global CSS, Tailwind, fonts
or environment variables. Authenticated endpoints, URL parameters, conversion
to JavaScript, RTL and Tailwind prefixes are outside this first version.
Inspect imports and run the project's own checks before merging any update.

### Shared JSON properties

Native registries can request individual scalar values in existing JSON data
files. The application must explicitly allow the file in `install.jsonTargets`.
See the [example and restrictions](website/src/content/docs/REGISTRY_FORMAT.md#shared-json-properties)
for supported paths and pointers. Regpick preserves matching pre-existing
values and local edits. Removing the last owner deletes only an unchanged
value created by Regpick. Projects with JSON claims use lockfile v5.

### Shared CSS variables

Named shadcn registries can supply `cssVars.light` and `cssVars.dark` for
existing `:root` and `.dark` blocks in the project's `tailwind.css` file.
Regpick 0.45.0 also maps `cssVars.theme` to an existing Tailwind v4
`@theme` or `@theme inline` block. Upgrade all consumers before using it.
Preview with `regpick add @acme/button --diff`. If two items require the
same value, the preview shows one declaration and both owners. Conflicting
requirements stop the plan. Removing the last owner deletes only an unchanged
declaration created by Regpick. Matching pre-existing values stay in place.

Projects with CSS claims use lockfile v4 unless JSON claims require v5. Upgrade the CLI in CI and for all contributors before
committing that state. See the [examples and limits](website/src/content/docs/COMMANDS_STORIES.md#shared-css-variables).

Regpick 0.51.0 and later also accept standalone `:root` and `.dark` rules directly
inside a top-level `@layer base`, plus a single top-level `@theme static`
block for Tailwind v4. Upgrade all consumers and CI before adopting these
layouts. Duplicate targets across layers still block the plan. A CSS conflict
identifies the owners and the declaration location when available.
Use `regpick doctor` to check local drift.

### Track files already in your project

Use the commit that first installed the unmodified files. For an
unedited component, omit `--from` to compare with the current working tree.

```bash
regpick track @acme/button --from <install-commit> --dry-run --json
regpick track @acme/button --from <install-commit>
regpick update button --merge --diff
```

For a native catalog use `regpick track ./catalog button --from <install-commit>`.
Regpick compares the transformed registry files with Git blobs from the chosen
commit. It can read a checked-in original manifest, project aliases and TS paths
from that revision. Remote registries must still serve matching bytes. The
current checkout supplies endpoints and any executable plugins. Review project
configuration before running the CLI.

A preview returns `ready`, `already_tracked` or `unverified`. A mismatch, a
missing file or an incomplete proof blocks the entire group and exits 1.
Use `--diff` to inspect differences, which may contain private source code.
An approved track records a private merge base and `regpick.lock.json`. It
leaves project code, CSS, environment variables and packages alone. In scripts
use `--yes` after reviewing the preview. Run `regpick doctor` to check packages.

For new files under `@shadcn`, Regpick keeps imports from `"cn"` when the item
declares `cn` or a versioned `cn@…` dependency. Otherwise the existing utils
alias rule applies. A manual import change still blocks verification.

Some shadcn 4.24.1 batches retain a leading `"use client"` even with
`"rsc": false`. When `needsInstallationCommit` appears, retry with `--from`
and the original commit. Regpick requires a hash match for the entire file,
including the exact directive from the registry. It records that choice per path
and replays it on selective updates. Automatic detection of a retained directive
is disabled when the project runs custom transform plugins.

The top-level `bases` field describes storage requested for **new** records.
For existing components check `existingBases.storage`, `verified`, `total`
and `unreadable`. Repeating `track --portable` leaves existing storage alone.
Review `regpick update @acme/button --portable --diff` to prepare a conversion.
Applying that update can also install newer upstream files.

To reproduce the interoperability test with the reference CLI on Node 24,
install it outside the checkout and pass its directory to the test.

```bash
npm install --prefix /tmp/regpick-reference --ignore-scripts shadcn@4.24.1
node scripts/test-shadcn.mjs /tmp/regpick-reference/node_modules/shadcn
```

## Conflict report types (since 0.55.0)

Import `ConflictReport` and `ResourceKind` from `regpick` to share reporting
code between the CLI and Project API. Package conflicts now distinguish
components with the same name from different registries by lockfile key.
See the [report contract](website/src/content/docs/COMMANDS_STORIES.md#shared-conflict-report-types).

## Review updates in a terminal

Run `npx regpick update` without arguments outside CI. Regpick tries independent
merges in memory, counts file conflicts and flags missing originals. Select
components with Space and Enter, resolve file conflicts, then choose **Show
planned file diffs** to inspect the proposed writes. You can cancel or apply
the update. For files written without portable bases, you can save the
incoming originals privately for the next merge. Package installation
requires separate approval.

For a read-only report, run `npx regpick preview update --merge --diff`.
Commands with explicit arguments keep their existing behavior.

## Review several files (since 0.54.0)

Run `regpick update` in a terminal and select the components. When at least
two file conflicts remain, choose **Review several files**. Select paths with
Space and confirm the selection with Enter. Compare the selected diffs,
keep local edits or accept the incoming versions. Replacing local changes
requires confirmation. An empty selection returns to individual review.
Abort cancels all decisions for the update before any files are written.
In the guided `regpick update` flow, review each conflicting CSS variable
or JSON property after file decisions. Keep the local value unmanaged,
accept the registry value or skip a component and its dependents.
Owners must agree on one requirement. Incompatible package ranges still
block writes. Review the listed components and ranges before retrying.

## Check conflicts in CI (since 0.53.0)

```bash
npx regpick conflicts add ./registry.json button card
npx regpick conflicts update --merge --check --json > conflicts.json
```

The report combines file, CSS variable, JSON property and package conflicts.
With `--check`, exit 2 means conflicts, 1 means the review failed and 0 means
no conflicts were found, even if an update is available. Without `--check`,
both completed reviews exit 0. Unverified packages are warnings.
An empty selection also returns zero. Check coverage with `update --dry-run --json`.
See [resource conflicts](website/src/content/docs/COMMANDS_STORIES.md#review-resource-conflicts)
for selection and output details.

## Inspect changes

```bash
npx regpick add ./registry.json button --dry-run
npx regpick status
npx regpick doctor
npx regpick update --diff
npx regpick update --check
npx regpick update --check --json
```

These commands leave project files, dependencies and pending journals untouched.
Use `update --check` in CI to fail when updates are available or a registry cannot
be checked. Preview JSON includes the number of components and registries
compared in `scope`. Run `doctor` separately to verify local project health. Add `--json` to distinguish `updates_available` from `error` in scripts.
JSON output also works with `list`, `validate`, `status`, `doctor` and installation previews.
Validate the output with the [v1 result schema](regpick.result.schema.json).
Run `update` in a terminal to compare conflicting files and choose which edits
to keep. Unattended updates stop on conflicts unless you pass `--overwrite`.
See the [command guide](website/src/content/docs/COMMANDS_STORIES.md).

### Apply the plan you reviewed

```bash
regpick update button --merge --check --diff --json
regpick update button --merge --expect-plan <reviewed-plan-id>
```

Copy `planId` from the reviewed result. Keep the same component selection,
registry, exclusions, merge and base options. The CLI recomputes the plan under
the project lock and rejects changes to the inputs or file operations, including
an update that has disappeared. Preview-only options do not affect the ID.
In a non-interactive terminal, approval still requires `--yes`. A matching ID
never resolves a conflict. Treat it as an equality check and keep approval
decisions in your review process.

Regpick 0.45.0 uses the v2 update digest. It includes conflict decisions and the
exact package manager commands. Generate a fresh preview for plans reviewed
with 0.38.0. Lockfiles stay at v3 unless a component requires CSS variables.

### Check an unpublished registry candidate

```bash
regpick update --registry @acme --candidate ./release.json --merge --check --json
```

Choose one installed registry. Supply one local JSON file containing an inline
item, an array or an `items` catalog with complete file contents. A source
index with paths alone cannot identify a reproducible release. Regpick checks
the artifact in place of that registry. Other named dependencies still use
their own configured endpoints. Use `--offline` to restrict network access.

The SHA-256 `candidateId` covers the exact bytes of the input file. A successful
preview also returns `externalDependencies`, including for `no_updates`.
Read each resolved item's qualified `name`, candidate-specific `id`, optional
version (`null` if absent) and `revision` locally. A reached external dependency
kept by `--exclude` has status `retained` with no revision. An empty array
means the selected graph reached no external items.

This check cannot approve installation. Once published, preview the tracked
registry again for an actionable `planId`.

### Review updates in CI

Run both checks in a consumer with the [review script](examples/ci/review.mjs)
and the pinned CLI. This Bash example keeps the raw project result local.

```bash
(
  set -o pipefail
  doctor=$(mktemp) || exit 1
  trap 'rm -f "$doctor"' EXIT
  status=0
  npx regpick doctor --json > "$doctor" || status=$?
  npx regpick update --merge --check --json |
    node examples/ci/review.mjs --doctor "$doctor" || status=$?
  exit "$status"
)
```

The [CI examples](examples/ci/README.md) include a read-only GitHub Actions
job, a candidate check across projects and an eleven-project demo.
For a candidate, use `summarizeCandidate(updateResult, doctorResult)` from
`regpick/review` and collect the version 3 summaries with
`reviewTable(rows, candidateId, { requireExternalRevisions: true })`.
Keep raw CLI output local. Update all exporters and the collector together.
For live updates, `summarizeProject` returns version 2 with separate upstream
and local results. `summarizeUpdate` returns version 1 for upstream-only clients.

### Compare candidate readiness across applications

Regpick 0.49.0 and later export `summarizeReadiness` and `reviewReadiness` from
`regpick/review`. Run each candidate preview with `--merge --explain --typecheck`
and check the same checkout with `doctor --bases`. Share the version 4 summary
with the collector. Keep full diagnostics, Git commits, plugin names and
source paths in the consumer.

The collector distinguishes current applications, proposed updates ready
for review, blocked applications and incomplete checks. It compares plugin
and external dependency revisions within each trusted profile. See the
[CI example](examples/ci/README.md#compare-candidate-readiness) or run
`node examples/ci/readiness.mjs` after building the checkout.

Regpick 0.50.0 and later also export `evaluateReadiness` for JSON consumers and
`renderReadinessMarkdown` for a [limited CI table](examples/ci/README.md#limit-the-ci-table).
The full roster always determines the result. Run `npm run benchmark:review`
after building to compare synthetic rosters of 100, 1,000 and 10,000 projects.

### Check proposed TypeScript changes

With Regpick 0.47.0 or later, use
the consuming project's trusted TypeScript installation to check the exact
proposed writes in memory. The [standalone CI script](examples/ci/README.md#check-proposed-typescript-in-memory)
works with 0.46.0 using a fresh `--diff --json` preview.

```bash
regpick add ./catalog button --typecheck
regpick update --merge --typecheck --tsconfig tsconfig.app.json --json
```

The check includes existing callers and merged files. It never installs
packages or applies the plan, even with `--yes`. Use a single application
config without project references. Check the [limitations and exit codes](examples/ci/README.md#check-proposed-typescript-in-memory)
before using this as a CI gate.

## Select updates

```bash
npx regpick update button dialog --diff
npx regpick update button --registry ui
npx regpick update --registry ui --exclude legacy-button --check --json
```

An explicit selection skips the interactive component picker. Regpick also
checks required registry dependencies. Use `--yes` to approve package installs.

## Merge local edits

```bash
npx regpick add ui button --save-base
npx regpick update button --merge --diff
npx regpick update button --merge
```

`--save-base` keeps a private copy of the transformed registry file for
future updates. `--merge` applies independent line edits and refreshes the
base. Unresolved conflicts still require review. Read the
[merge guide](website/src/content/docs/COMMANDS_STORIES.md#merge-local-edits)
for existing installs and cleanup.

### Review a same-line JSX conflict

`regpick update --merge --diff` can suggest one opening tag when both sides
add different static attributes at distinct positions on a single self-closing
`<button>`. The original must have a final, unchanged `{...props}` spread.
Check its precedence and test the button. The preview keeps
`action: "conflict"` and labels any suggestion `review_only`. Regpick never
applies a suggestion, even with `--yes` or a matching plan ID. Without
`--diff`, JSON contains no suggested source.

### Share merge bases with a team

Use `--portable` on `add` or `track`, or enable it for an installed component
with `regpick update button --portable --diff` followed by
`regpick update button --portable`. Review the update too, as the same command
can bring in a newer version. Later updates refresh the portable originals.

The setting is per component. Commit `regpick.lock.json` and
`.regpick/bases/` together. Add `/.regpick/bases/** -text` to
`.gitattributes` to preserve exact bytes across operating systems.
Each filename is the SHA-256 of a **plain-text registry original** after
transforms. Review the content and its license before sharing it. Use private
bases for sensitive code. Regpick never copies a local edit into a base.

`cache clean` leaves these files alone. `doctor` checks the stored hashes.
A missing or altered original cannot silently fall back to another developer's
cache. Restore it from version control. Old originals are retained across
updates and removal so other branches can still reference them.

### Check whether a teammate can recover merge bases

With Regpick 0.48.0 or later, run these
read-only checks before editing a shared component.

```bash
regpick doctor --bases --json
regpick track @acme/button --bases --offline
```

`doctor` checks each tracked file against its configured storage. It compares
the lockfile and portable originals with the exact bytes in one local Git
commit, `HEAD`. Staging files alone leaves the previous commit in effect.
`mergeBases.ready` requires at least one tracked file, no skipped paths, all
originals verified in portable storage and a matching copy of each original
and the lockfile in that commit. Private bases can work locally while this
flag is false. Git availability, the commit ID and per-file evidence appear
in the report. Push the commit and check the receiving clone separately.

`track --bases` implies a preview even with `--yes`. It shows which existing
originals could be verified without changing their storage. Only `doctor`
compares the bases with `HEAD`. The usual `track --from` still checks the
installation commit for newly tracked files.

Use the bundled schema when requesting these details. Without `--bases`
the JSON shape is unchanged. For [CI](examples/ci/README.md#check-merge-bases-in-a-clone),
check both the normal doctor status and `mergeBases.ready`. A successful
base check cannot guarantee a conflict-free merge.

## Remove components

```bash
npx regpick remove button --dry-run --json
npx regpick remove button
```

Regpick removes the selected lock records and deletes only unchanged tracked
files inside the project. It keeps local edits, installed packages and unselected
components. Review the [removal guide](website/src/content/docs/COMMANDS_STORIES.md#remove-components)
before using `--yes` in a script.

## Validate a registry

```bash
npx regpick validate ./registry.json
npx regpick validate https://example.com/registry.json --json
```

Use the [registry schema](regpick.registry.schema.json) for editor hints.
For a root-level `registry.json` in a project with Regpick installed, add
`"$schema": "./node_modules/regpick/regpick.registry.schema.json"` to the manifest.
Run `validate` to check file availability, dependency cycles, destination collisions
and package compatibility before publishing. After loading a native registry,
validation reports independent JSON property and CSS variable conflicts together.
Resolver errors identify the component and zero-based `resources[index]`.
To check multiple declarations without a project, use
[`testResources`](website/src/content/docs/CONFIGURATION_REFERENCE.md#test-a-plugin-contract)
from `regpick/plugin`. See the [executable example](examples/plugin-contracts.mjs).

For a native TS/TSX directory, `regpick pack ./ui` infers sibling dependencies.
When `dialog.ts` imports `./button` and the directory contains `button.ts`,
installing `dialog` also installs `button`. Repack existing sources or add
`"registryDependencies": ["button"]` manually. Native `validate` checks
relative imports against the files reachable from each component.

Before writing, `add` and `update` check literal relative module imports and
recognized shadcn aliases in the proposed code. A project file can satisfy an
import without becoming managed. A missing module blocks the write, even with
`--overwrite`. Run your own type checks for exports, other aliases and bundler
resolution. See the
[registry guide](website/src/content/docs/REGISTRY_FORMAT.md).

### Check a shadcn build

```bash
regpick validate public/r --format shadcn --registry @acme --select command --json
regpick pack public/r release.json --format shadcn --registry @acme --select command
```

Use a complete local directory containing `registry.json` and built
`<name>.json` files. Omit `--select` to check the whole build. A selection
includes its declared local dependencies. Each included item must work on its
own. A bare dependency such as `button` means `@shadcn/button`. Qualify
dependencies from your own registry with its namespace.

The check uses a standard `src/` layout, the usual shadcn aliases and a
project-provided `@/lib/utils`. It follows literal local imports, checks
file targets and compares declared package ranges. It reads no executable
project config and makes no network requests. Inspect `build.blocked` and
`issues[].affected` in the JSON report. Review `build.externalDependencies`
and `build.externalImports` in a consumer with its own aliases and packages.
Run TypeScript and your normal application tests there.

On success, `build.candidateId` is the SHA-256 of the bytes that `pack` will
write for the same inputs. `pack` checks again before writing and requires
`--force` to replace a candidate. For a partial candidate, limit the consumer
review to the matching tracked item, e.g. `regpick update @acme/command
--registry @acme --candidate ./release.json --merge --check --json`.

From Node.js use `client.validate("public/r", { format: "shadcn",
registry: "@acme", components: ["command"] })`. Omit `components` for all items.

### Check the shadcn file format

```bash
regpick validate ./registry.json --format shadcn
regpick validate ./public/r/button.json --format shadcn --json
regpick validate @acme
```

The first two commands check one local JSON document against the
[shadcn registry and item schemas](https://github.com/shadcn-ui/ui/tree/a3ba5d44947e53034ac124f728e20b3b5b20e53f/apps/v4/public/schema)
bundled with this build. They ignore executable project configuration,
`include` references and remote schema URLs. A catalog with `items` or
`include` uses the registry schema. Other documents use the item schema.
Use `client.validate("registry.json", { format: "shadcn" })` from Node.js.

The third command checks whether Regpick can plan the entire named registry
together in this project. Valid shadcn items can still require unsupported
global changes or incompatible versions of the same dependency. To test a
specific selection, run `regpick add @acme/button --diff`.

## Work offline

```bash
npx regpick validate ui --cache
npx regpick add ui button --offline --yes
npx regpick cache list
```

HTTP caching is opt-in and scoped to the current project. Offline mode skips
package installs. See the [cache guide](website/src/content/docs/COMMANDS_STORIES.md#work-offline)
for freshness and cleanup rules.

## Plan from Node.js

Install `regpick` in your project and use the read-only client in an ES module.

```js
import { createRegpick } from "regpick";

const regpick = createRegpick({ cwd: process.cwd() });
const plan = await regpick.plan({ registry: "ui", components: ["button"] });
if (plan.status === "error") throw new Error(plan.error.message);
console.log(plan.components, plan.packages);
```

Use a configured alias such as `ui`, a path or a registry URL. The client
returns the same versioned results as `--json`. It can inspect a project,
validate a registry and preview additions, updates and removals. See the
[Node.js guide](website/src/content/docs/COMMANDS_STORIES.md#plan-from-nodejs)
for options, cancellation and trust requirements.

### Experimental project API

Use [`openProject`](website/src/content/docs/COMMANDS_STORIES.md#plan-a-project-operation)
to plan `add`, `update`, `track` and `remove`. Additions and updates support
per-file conflict decisions. Review the final preview and
package commands before passing a ready reference to `openWriter` from
`regpick/write`. Candidates are preview-only.

**Since 0.52.0.** Call `reviewConflicts` before an `add` or `update`
to see file questions, blocked CSS variables, JSON properties and incompatible
or ambiguous package requirements together. The report covers the initial
selection. Skipping a component can also drop its dependencies.

```js
import { openProject } from "regpick";

const project = openProject();
const report = await project.reviewConflicts({ kind: "update" });
if (report.status === "error") throw new Error(report.error.message);
console.table(report.conflicts);
console.log(report.counts, report.unverifiedPackages);

if (report.draft) {
  // Keep the local version of each listed file after reviewing the selection.
  const ids = report.draft.questions.map(({ id }) => id);
  const plan = await project.resolve(report.draft, [{ ids, choice: "local" }]);
  console.log(plan.status);
}
```

You can combine groups with individual answers. Use each active ID once.
For `skip-component`, answer one question per skipped component. A stale
draft requires a fresh review. Reconcile document and package conflicts
manually and repeat the check. Invalid documents and disallowed targets
return errors. Unverified package names are listed separately from conflicts.
Keep drafts private because they contain source identifiers. Conflict rows
omit file contents and document values. Even with zero conflicts, use
`project.plan` and inspect the resulting plan before approving a write.

The [release review API](website/src/content/docs/COMMANDS_STORIES.md#check-approved-external-revisions)
can verify one consumer against approved revisions or compare groups of
applications by profile. For private registries, [`regpick/plugin`](website/src/content/docs/CONFIGURATION_REFERENCE.md#source-and-file-extensions)
provides a source loader and a file transform.

**Experimental since 0.44.0.** [Resource definitions](examples/resource-plugin) let a
project map a native registry token to shared JSON properties and CSS variables.
The example uses a single radius for two components. Upgrade all consumers and CI
jobs to 0.44.0 or later before publishing such items.

## Development

See the [architecture guide](website/src/content/docs/architecture.md) for the command flow, code layout, and recovery limits.

Use Node.js 24 and npm. Checks on pull requests and pushes to `main` also exercise the CLI on Node.js 22.

```bash
npm ci
npm test
npm run list -- ./examples/simple-utils-registry/registry.json
```

After building from source, run `node bin/regpick.js update --explain --cwd /path/to/project`
to see which components are current or pending, which plugins ran and which
targets they handled. This is a preview, even with `--yes`. Add `--diff` to see
patches. Use `update --explain --json` to include local plugin metadata in
JSON. Default previews keep the previous result shape.
The [two-project example](examples/pilot/plugin-review.mjs) demonstrates
how plugin versions affect approvals. Both features are experimental in 0.45.0.

For a local count of repeated HTTP reads, run one command from the checkout
with the optional diagnostics script.

```bash
node --import ./scripts/count-http.mjs bin/regpick.js update --check --json --cwd /path/to/project
```

The script writes three counts to stderr when the process exits. `requests` counts
GETs through Node's Undici client, including redirects and plugin requests.
`unique` counts distinct targets including query strings. `overlapping` counts
requests started while another GET for the same target was still pending.
The script keeps target hashes in memory and prints only counts. Ordinary CLI
results and errors can still contain private details. Matching targets alone
do not establish that responses can be shared.

The test setup runs type checking, linting and the build before the unit and end-to-end tests.
Use `npm run test:integration` to run the end-to-end CLI tests on their own.
After `npm run build`, use `npm run test:package` to pack the CLI, install it in
a temporary consumer project, check its public types and run it with npm.
For each JavaScript entry point, the test compares runtime exports against the
values declared by TypeScript. Missing and unexpected names both fail the test.
Compatibility checks fetch 0.44.0 and 0.59.0 from npm with `--prefer-offline`,
verify pinned SHA-256 digests and unpack with `tar` in temporary directories. It compiles [one consumer](scripts/consumer-0.44.mts)
against each package separately and checks current, pending and error results
against both JSON schemas. See the [compatibility and migration notes](website/src/content/docs/roadmap.md).
Use `npm run test:package -- npm pnpm yarn bun` with those tools on your PATH
to exercise automatic detection and installation of local fixture packages.
Add `--examples` to install both [example registries](examples/README.md) and
the [website demo](website/src/data/demo.json) in separate temporary npm
projects and compile their source with strict TypeScript.
This additional check downloads the examples' dependencies with lifecycle
scripts disabled.
CI tests the packed CLI on Linux, Windows and macOS, including a separate
Linux check on the minimum supported runtime, Node.js 22.13.0.
The release command also runs `npm run test:package` with npm after setting
the new version and before publishing. A failed installation, type check
or CLI test stops the release.

After publication a separate read-only job checks out the released commit,
waits for the public npm dist-tag and runs `npm run test:package -- --published`.
This mode installs `regpick@latest` into a fresh consumer with a new npm cache
and lifecycle scripts disabled. It compares the installed package version
with the checkout before executing any Regpick commands. A mismatch fails
the job. It cannot undo a publication.

To share a test build, run `npm run pack:preview` on a clean commit. The
script rebuilds the CLI and writes a private, versioned tarball and a SHA-256
checksum under `dist-preview/`. Supply a different output directory with
`npm run pack:preview -- ./artifacts`. It leaves the checkout version and Git
tags unchanged. Check the actual archive with
`npm run test:package -- --archive ./dist-preview/regpick-VERSION.tgz`,
using the generated filename.

To run the website walkthroughs with the same private archive, build the
website and pass an absolute path to the archive. This tests the getting
started demo, the local merge in `HOW_TO.md` and Git tracking in temporary
projects.

```bash
npm run docs:build
npm run test:demo --prefix website -- --archive /absolute/path/to/regpick-VERSION.tgz
```

The release workflow on `main` uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).
In the npm settings for `regpick`, authorize the GitHub Actions publisher
`akariworks-dev/regpick`, workflow `release.yml`, with no environment.
Select **Allow npm publish** for direct releases. Publishing sets the `latest`
tag without a separate `npm dist-tag` command, so leave **Allow npm dist-tag**
unchecked.

The npm CLI exchanges the runner identity when it publishes. An expired
`NPM_TOKEN` is ignored in this mode. To use a working token instead, set
the Actions repository variable `NPM_AUTH_MODE` to `token` and configure
the `NPM_TOKEN` secret. Use the Release workflow's dry run to check the
release plan without publishing. It cannot verify the npm trust relationship.

Run `npm run schema:generate` after changing the [configuration](src/domain/configModel.ts),
[registry](src/domain/registryModel.ts) or [result](src/domain/models/results.ts)
models. Tests check the published schemas against the models, examples, packed
manifests and actual CLI responses.

The documentation site uses Astro 7 and has a separate lockfile. Use Node.js 24 for this workflow.
Run `npm ci --prefix website` and `npm run docs:dev` from the repository root.
When Astro starts in the background, use `npm --prefix website run dev -- status` to check the server
and `npm --prefix website run dev -- stop` to stop it.
Use `npm run docs:build` to build the static site and check local links and section anchors.
