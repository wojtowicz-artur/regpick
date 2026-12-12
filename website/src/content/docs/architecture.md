---
title: Architecture
description: Follow a Regpick command from argument parsing to file writes and recovery.
---

Regpick has two entry points. The executable starts at `bin/regpick.js` and runs
the CLI in `src/index.ts`. Importing `defineConfig` from `regpick` loads
`src/config.ts`, so a configuration file can use the public API without launching a
second CLI process. This entry point exports an identity function, SDK types and
the [read-only Node.js client](/commands_stories/#plan-from-nodejs). The client
loads its query implementation on first use. Configuration imports stay small
and also work in older CommonJS templates loaded by Regpick.

The CLI uses Effect 4. The build bundles the parts it uses and copies the
upstream license and notices into `dist/licenses/effect`. Consumers do not
need Effect to run Regpick or to type-check their configuration. The packed
package test checks both use cases outside the development checkout.

## Where a change belongs

| Concern | Source | Test the change with |
| --- | --- | --- |
| Arguments, aliases for flags, command selection | `src/interfaces/cli/parser.ts` | `src/interfaces/cli/__tests__` |
| Command results and terminal or JSON output | `src/domain/models/results.ts`, `src/interfaces/cli/output.ts` | `src/__tests__/e2e/json.e2e.test.ts` |
| Programmatic plans and inspections | `src/sdk/client.ts`, `src/client.ts`, `src/query.ts` | `src/__tests__/e2e/client.e2e.test.ts` and `npm run test:package` |
| Configuration defaults and validation | `src/domain/configModel.ts`, `src/interfaces/config` | `npm run schema:generate` and the configuration tests |
| Plugin contracts | `src/sdk` | `npm run typecheck` and the plugin tests |
| Dependency ordering, output policy, selection and tracking | `src/domain` | `src/domain/__tests__` |
| Registry formats, source selection and adapters | `src/domain/registryModel.ts`, `src/registry` | `npm run schema:generate` and `src/registry/__tests__` |
| Orchestration and user decisions | `src/workflows` | `src/workflows/__tests__` |
| File operations, HTTP, recovery and package managers | `src/execution` | `src/execution` tests and `npm run test:integration` |

The parser converts arguments to a typed command and resolves the project directory
once. The composition root in `src/bootstrap.ts` connects Effect services.
A workflow requests services through their ports. Tests can supply controlled
implementations to reproduce failures without running a real package manager.

The list, inspection and preview workflows return a typed `CommandResult`.
The CLI renders the same result for a terminal or serializes it as JSON. It
chooses the exit code separately so a failed project check or a pending update
retains its detailed result. Only explicit diff requests add patch text to the
preview. The JSON renderer never serializes a raw installation plan.

`src/query.ts` validates method inputs and constructs only inspection or preview
commands. It calls `commandProgram` directly, without invoking the CLI parser
or terminal renderer. Both clients use `src/interfaces/result.ts` to add the
schema version and expose only public error fields. A shared prompt service
rejects unexpected interactive choices in JSON mode and in Node.js queries.

`npm run schema:generate` emits the configuration, registry and CLI result
schemas. `src/registry/jsonSchema.ts` uses the manifest decoder's field
definitions and adds rules for inline components, references and file sources.
The [registry schema](/registry_format/#check-a-manifest-in-your-editor) is
checked against the example registries and output from `pack`.

The result models in `src/domain/models/results.ts` provide the TypeScript
types. `src/interfaces/cli/resultSchema.ts` adds the version field, help
response and application error codes. End-to-end tests check real stdout
against the published `regpick.result.schema.json` with Ajv. Effect Codegen
also generates the standalone `RegpickResult` union in `src/sdk/results.generated.ts`.
The consumer type tests compile this union without installing Effect. The CLI uses
type-only imports for these models and loads no result validator at runtime.

Plugin authors can import `PluginConfig`, `TransformContext` and `RegpickPlugin`
as types from `regpick`. The SDK defines the settings available to a plugin.
Type tests compare `RegpickConfigInput` and `RegpickConfig` with the schema's
input and output types, and `PluginConfig` with the resolved configuration
after module resolution. The CLI owns validation and defaults.

The `init` workflow asks `InitConfigPort` for the local destination and a deferred
write. Discovery skips parent configurations and does not execute the existing
file. The write stays bound to the path shown in the prompt. When the path was
absent, exclusive creation protects a file created by another process in the meantime.

## Services by command

Every command uses filesystem and prompt services. After parsing the intent,
`commandProgram` provides the additional services required by that branch.

| Command | Additional work |
| --- | --- |
| `status`, `doctor` | Read the lockfile. Resolve the external path policy only if a target lies outside the project. |
| `list` | Load registry settings, plugins, HTTP and registry adapters. |
| `cache list`, `cache clean` | Inspect or clear the current project's cache without loading project configuration, registry adapters or recovery. |
| `validate` | Resolve registry dependencies and output paths, check package requirements and read all source files without installing components. |
| `remove` | Read the lockfile and inspect ownership and file hashes. Resolve configured aliases only with `--registry`. The write path also uses the project lock and journal. |
| `init`, `pack` | Lock the project and check for pending recovery. Only `init` needs the configuration writer. |
| `add`, `update` with a preview flag | Load the registry and lockfile, then show the proposed changes. Patches and eligible three-way merges load the diff library on demand. |
| `add`, `update` with writes | Hold the project lock, check for recovery, plan changes and provide the file writer for a pending installation. The process runner loads Execa when it has a command to run. |

The tests in `src/__tests__/bootstrap.test.ts` exercise these branches.
`src/__tests__/architecture.test.ts` checks internal imports for cycles and
keeps dependencies on adapters out of the domain and SDK.

## Keeping package decisions consistent

The initial install plan lists components and file destinations. If every
file in a component is skipped, Regpick recomputes the dependency graph
from the remaining explicit choices. An installed copy from the same
source can satisfy a skipped dependency. A component that only declares
packages stays in the selection if it is still required or explicitly chosen.

`src/domain/registryGraph.ts` walks the incoming manifest and the proposed
installation separately. Each walk visits dependencies before their consumers
using an explicit stack. The second walk starts at changed records and follows
references within each registry, including older versions retained by the
user. It catches missing dependencies and cycles introduced by mixing versions.
`doctor` starts at every installed record so it can also flag existing problems
outside the selection.

After selection, `planComponent` in `src/domain/changeSet.ts` determines what
each component requests. An update requests installation only for packages
added since the last recorded version. Validation covers all packages required
by the changed components and their transitive registry dependencies. For each
of these names the planner collects constraints from the entire proposed lockfile.
It compares them with the declarations in `package.json`. Runtime requirements
take priority over development ones. The `doctor` command uses the same planner
for every package in the current lockfile.

`src/domain/versionRanges.ts` intersects the alternatives in npm SemVer ranges
and preserves prerelease restrictions. For example, `1 || 2`, `2 || 3` and
`1 || 3` overlap in pairs but have no common version. An empty intersection
stops planning before the journal or package commands. A compatible declaration
needs no installation. Manager-specific sources that cannot be compared are
reported separately.

## Installing and updating components

1. **Select components.** For `add`, resolve the source and item selection. For
   `update`, apply name and source filters to installed components before
   loading registry manifests. Both commands resolve registry dependencies
   before planning destinations. Retain the full lockfile when checking
   ownership and package compatibility for a partial update.
2. **Read the project.** `src/workflows/targets.ts` checks destinations, including
   linked directories, and snapshots file hashes. Regpick protects its state
   files and Git metadata at both the requested and resolved paths. For `add`, the user can skip
   existing files. Unmanaged paths skipped during installation stay excluded.
3. **Prepare files.** `src/workflows/files.ts` loads content with bounded
   concurrency, rewrites import aliases, runs transform plugins in order and
   hashes the results. The alias transform and `pack` share the lazy-loaded
   parser in `src/domain/moduleSpecifiers.ts`. Aliases replace only module
   literals at their original offsets, preserving surrounding source text.
4. **Plan changes.** `src/domain/changeSet.ts` compares the installed, local and
   incoming hashes for each file. The same plan drives previews and writes.
   Regpick checks ownership across registries and compares requested packages
   with the project's declarations before asking for approval.
5. **Commit.** After dependency approval, Regpick rechecks package declarations.
   `src/workflows/commit.ts` rechecks the project snapshot, writes
   the journal and backs up existing project files. The file writer checks
   the destination and current hash immediately before replacement. The
   workflow checks the lockfile again, replaces it, runs approved
   package commands and clears the journal.

## Recovery limits

Each file replacement is atomic. The whole operation spans several files and can
stop between steps. Only one writer per project can run at a time. A concurrent writer fails before reading state. Retry it after the first command finishes. The project lock uses a unique process marker in `.regpick-lock`. A later writer can reclaim it if the local owner is no longer running. A lock from another host requires manual verification. Read-only commands such as `list` leave the journal alone.

Regpick publishes new component files, lockfiles and journals with an exclusive
hard link from a complete temporary file in the same directory. This requires
hard-link support and prevents replacing a file another process just created.
Existing files retain their permission bits. Before replacing a state file,
Regpick compares its current bytes with the hash from the last read. A
lockfile migration or a formatting change can produce different bytes even
when the decoded values agree. Regpick cannot lock out editors between the
last hash check and a rename. Avoid editing files during an installation.

At the next write command, `src/workflows/recover.ts` checks
`.regpick-journal.json` before starting new work.

| Last completed step    | Next command                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Prepared files         | Restore overwritten or deleted files and remove new files if their hashes match.         |
| Committed files        | Also restore the saved lockfile when available.                                         |
| Committed lockfile     | Preserve the files and lock records. Warn if dependency installation may be incomplete. |
| Installed dependencies | Clear the remaining journal.                                                            |

A failed rollback leaves the journal in place and stops the command. Private
backups of overwritten project files live in the system temporary directory
until the journal is cleared. Recovery checks both the saved bytes and the
current file before restoring. New journals also record the expected lockfile
hash. If the lockfile matches neither the previous state nor the planned
replacement, full rollback stops before touching any files. If the original
lockfile is still in place, recovery skips the rewrite. A new journal records
whether the project started without a lockfile. In that case rollback removes
the first lockfile only if its bytes still match the interrupted write.
With older journals, recovery refuses to delete files without checksums or
overwrite a different lockfile it cannot verify. Missing backups,
new edits, external files and package manager operations require manual review.

Removal records the original file hash and permissions, with `after: null`
for a planned deletion. Recovery restores a missing file by creating a hard
link to a complete temporary copy in the same directory. It cannot replace a
file recreated while recovery was running. If a process stops between creating
the link and removing its temporary name, recovery derives that one name from
the journal ID and target filename. It checks that both names still refer to
the same file on the same device before cleaning up. A temporary file left
before the link was created cannot be verified this way. Regpick leaves it
for manual review and uses another name on retry. If the filesystem lacks hard-link
support, the journal remains available for manual recovery.

Keep existing work in version control. The update planner compares transformed
registry content with the last installed hash and the current file. Interactive
review and `--diff` use the same patch generator. Skipping a component
recalculates the selection through unchanged dependencies before checking
ownership and package requirements. A batch update stops on conflicts unless
the user explicitly passes `--overwrite`.

## Three-way merge

With `--save-base` or `update --merge`, Regpick stores transformed registry
content by SHA-256 in the project cache. The merge planner checks both the
entry checksum and the previous lockfile hash. It rechecks local bytes
against the planning snapshot. A missing baseline leaves a conflict.

`src/domain/merge.ts` expresses both diffs as edits in the original line
coordinates. It retains line endings and prefers replacements at the original
line numbers when they give a shortest diff. For edits that shift positions,
it checks alignments from both ends of each file and requires an unchanged
line between changes. Overlaps and alignments that produce different results
remain in conflict. Each input must
be UTF-8 text up to 1 MiB and 20,000 lines. Each diff has a 2,048-edit limit
and a 500 ms time budget. Regpick loads this code only for eligible conflicts.

The planned write and recovery journal use the merged bytes. The new
lockfile and saved baseline use the incoming registry content. This keeps
future local edits visible and lets recovery restore the customized version
after an interruption. If a commit fails, unused cache entries may remain.

## HTTP cache

`src/execution/cache.ts` scopes files to a digest of the absolute project
directory. A SHA-256 checksum covers each key and payload, detecting
corruption and accidental swaps. It does not authenticate a publisher.
The HTTP service handles freshness, conditional requests and offline reads.
The default service bypasses disk caching. An explicit `--cache` can write
to the cache even when a project operation is a preview.

## Measuring larger registries

Run the benchmark after building the CLI.

```bash
npm run build
npm run benchmark:registry -- --size=2000 --runs=3 --latency=10
```

The script creates temporary projects with one file per component and
dependency chains of up to five items. It reports median elapsed time,
including CLI startup, and HTTP requests per run. A loopback server simulates
the specified latency in milliseconds for each response. The inline and split
registries serve the same source code. The split registry uses a separate
HTTP request for each file. The script measures the first cache fill separately,
then compares warm and offline reads against the same split registry.

The planner indexes installed components by normalized registry source and
name. It keeps the original storage key for updates and the previous record
for previews, avoiding repeated scans of the full lockfile.

## Verifying a change

Run `npm test` for the CLI and `npm run docs:build` for the site. The test setup
builds the executable before running tests. When iterating on a prebuilt executable,
use `SKIP_BUILD=1 npm run test:integration` only if the build already contains the
source changes under test.

GitHub Actions runs project checks on pull requests and pushes to `main`.
Publication has its own workflow and requires npm authentication. A successful
project check verifies the code and documentation independently of publication.

[Original prototype decisions](/mvp-decisions/)
