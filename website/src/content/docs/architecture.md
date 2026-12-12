---
title: Architecture
description: Follow a Regpick command from argument parsing to file writes and recovery.
---

Regpick has two entry points. The executable starts at `bin/regpick.js` and runs
the CLI in `src/index.ts`. Importing `defineConfig` from `regpick` loads
`src/config.ts`, so a configuration file can use the public API without launching a
second CLI process.

## Where a change belongs

| Concern                                                       | Source                                          | Test the change with                                  |
| ------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| Arguments, aliases for flags, command selection               | `src/interfaces/cli/parser.ts`                  | `src/interfaces/cli/__tests__`                        |
| Configuration defaults and validation                         | `src/domain/configModel.ts`, `src/shell/config` | `npm run schema:generate` and the configuration tests |
| Dependency ordering, output policy, selection and tracking    | `src/domain`                                    | `src/domain/__tests__`                                |
| Local files, HTTP and registry formats                        | `src/registry`                                  | `src/registry/__tests__`                              |
| Orchestration and user decisions                              | `src/workflows`                                 | `src/workflows/__tests__`                             |
| File writes, lockfile, recovery and package manager processes | `src/interfaces/fs`, `src/execution`            | `src/execution` tests and `npm run test:integration`  |

The parser converts arguments to a typed command and resolves the project directory
once. The composition root in `src/interfaces/bootstrap/container.ts` connects Effect
services for configuration, plugins, prompts, filesystem access and registry adapters.
A workflow requests services through their ports. Tests can supply controlled
implementations to reproduce failures without running a real package manager.

## Keeping package decisions consistent

The initial install plan lists components and file destinations. Skipping every
file in a component can remove it from the selection. A component that only
declares packages stays in the selection.

After selection, `planComponent` in `src/domain/changeSet.ts` determines what
each component requests. An update requests only packages added since the last
recorded version. The workflow reads the project's `package.json` and passes
its declarations and the requests to `src/domain/dependencies.ts`. This pure
function removes duplicates, gives runtime dependencies priority over identical
development dependencies, and filters out declarations that already match.

The preview and the installation prompt use the same result. For example, if
the registry requests `@org/ui@2` and the project declares `@org/ui` at `1`,
the installation proposes `@org/ui@2`. The `doctor` command checks names only,
so it treats `@org/ui` as present.

## Installing and updating components

1. **Select components.** For `add`, resolve the source and item selection. For
   `update`, group installed components by their original registry. Both commands
   resolve registry dependencies before planning destinations.
2. **Read the project.** `src/workflows/targets.ts` checks destinations, including
   linked directories, and snapshots file hashes. For `add`, the user can skip
   existing files. Unmanaged paths skipped during installation stay excluded.
3. **Prepare files.** `src/workflows/files.ts` loads content with bounded
   concurrency, rewrites import aliases, runs transform plugins in order and
   hashes the results.
4. **Plan changes.** `src/domain/changeSet.ts` compares the installed, local and
   incoming hashes for each file. The same plan drives previews and writes.
   Regpick checks ownership across registries and compares requested packages
   with the project's declarations before asking for approval.
5. **Commit.** `src/workflows/commit.ts` rechecks the project snapshot, writes
   the journal and backs up existing project files. The file writer saves
   approved changes and the workflow replaces the lockfile, runs approved
   package commands and clears the journal.

## Recovery limits

Each file replacement is atomic. The whole operation spans several files and can
stop between steps. Only one writer per project can run at a time. A concurrent writer fails before reading state. Retry it after the first command finishes. The project lock uses a unique process marker in `.regpick-lock`. A later writer can reclaim it if the local owner is no longer running. A lock from another host requires manual verification. Read-only commands such as `list` leave the journal alone.

At the next write command, `src/workflows/recover.ts` checks
`.regpick-journal.json` before starting new work.

| Last completed step    | Next command                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Prepared files         | Restore overwritten files and remove new files if their hashes match.                   |
| Committed files        | Also restore the saved lockfile when available.                                         |
| Committed lockfile     | Preserve the files and lock records. Warn if dependency installation may be incomplete. |
| Installed dependencies | Clear the remaining journal.                                                            |

A failed rollback leaves the journal in place and stops the command. Private backups of overwritten project files live in the system temporary directory until the journal is cleared. Recovery checks both the saved bytes and the current file before restoring. If the backup is unavailable or the file changed again, recovery stops for manual review. External files and package manager operations require manual recovery.
Keep existing work in version control. The update planner compares transformed registry content with the last installed hash and the current file. A conflict stops the batch unless the user explicitly passes `--overwrite`.

## Verifying a change

Run `npm test` for the CLI and `npm run docs:build` for the site. The test setup
builds the executable before running tests. When iterating on a prebuilt executable,
use `SKIP_BUILD=1 npm run test:integration` only if the build already contains the
source changes under test.

GitHub Actions runs project checks on pull requests and pushes to `main`.
Publication has its own workflow and requires npm authentication. A successful
project check verifies the code and documentation independently of publication.
