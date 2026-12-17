---
title: Architecture
description: Follow a Regpick command from argument parsing to file writes and recovery.
---

Regpick ships one npm package. The executable starts at `bin/regpick.js` and runs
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

## Registry reads and cancellation

`src/registryLayer.ts` provides the registry service and the effective
configuration for a project. It gives the service HTTP access and a read-only
view of project files. Tracking a Git revision substitutes historical file
contents in that view. Remote endpoints still come from the current project.
The tracking guide and the installer share the same checks for inherited
compiler settings.

| Module | Responsibility |
| --- | --- |
| `src/registry/read.ts` | Select a reader, resolve the manifest location and read referenced file content. |
| `src/registry/service.ts` | Follow component references, normalize items, reject duplicate names and resolve resources. |
| `src/registry/source.ts` | Call source v1 plugins and enforce the inline manifest contract. |
| `src/integrations/shadcn` | Resolve a namespaced graph using project settings, then transform files and CSS variables. |
| `src/execution/fs/project.ts` and `src/execution/history.ts` | Supply live files and the Git overlay. |

Built-in readers compose Effect operations directly. Native references and
namespaced items each allow up to eight concurrent reads per batch. If one
request fails, Effect interrupts its siblings. The HTTP client combines
interruption with the command signal and the request timeout. A failed
request still reports its original registry error.

The CLI, SDK and plugin test helpers run Effect programs at their entry
points. The source v1 callback `getText` also returns a Promise, so its
bridge passes the individual load's cancellation signal to the HTTP effect.
Plugin code that starts its own requests must honor `context.signal`.
Interruption cannot undo completed I/O or force third-party code to stop.

## Cancellation during a write

The CLI forwards `SIGINT` and `SIGTERM` to the root Effect fiber. This closes
an active prompt and gives finalizers time to run. When interruption is the
only cause of failure, the CLI exits with code 1 and reports `UserCancelled`
in JSON mode. The SDK uses the same rule for a caller's `AbortSignal`.
A forced termination such as `SIGKILL` bypasses finalizers.

The project lock uses `Effect.acquireUseRelease`. An interrupted fiber can
finish before a Node.js Promise settles. Releasing the lock at that point
could let a second writer begin recovery while a rename is still in flight.

`src/execution/mutation.ts` registers a finalizer for each pending filesystem
mutation and package command. On interruption it forwards the abort signal
to the package runner and waits for the current operation to settle before
leaving the lock. The next step does not start. If the operation is slow,
cancellation can take time. A cancelled call can leave changed files and a
journal to recover. Abrupt process termination still relies on the journal.

## Plugin validation and approval

A configured source provides inline data. Regpick parses the manifest, looks up each declared kind in the project's resource definitions and checks returned CSS and JSON claims. Transforms operate on file content in configuration order before hashing. The engine groups claims by target, checks ownership and builds the proposed operations. Approval covers the ordered plugin configuration as well as the plan.

The [plugin contract reference](/configuration_reference/#plugin-contract-reference) describes the inputs and results. The [upgrade tests](/roadmap/#plugin-compatibility-before-10) exercise previously compiled modules. The host can reject invalid output before applying project changes. JavaScript already executed by the plugin has the permissions of the Node.js process.

## Architecture review after the transaction changes

The same `scripts/audit-foundations.mjs` inventory was run on the 0.89
configuration changes and the 0.99 package consent changes. It counts
TypeScript files in `src`, including generated declarations, type imports
and literal dynamic imports. Tests and their helpers are counted separately.

| Measure | 0.89 (`1efa7da`) | 0.99 |
| --- | ---: | ---: |
| Production files | 204 | 222 |
| Production lines | 19,536 | 20,084 |
| Distinct file dependencies | 1,004 | 1,073 |
| Test and helper lines | 18,284 | 19,721 |

The new application and transaction directories account for six files.
The application selects the write policy and handles consent. Transactions
own the lock, commit sequence and rollback. Project readers can rebuild
plans without importing any of those writers. The architecture tests enforce
that boundary for transitive imports.

Neither snapshot contained a file cycle or an unreachable module after
including the schema generator. The inventory found imports for every
runtime dependency. Static reachability alone cannot establish that every
branch of a module is still useful.

The development build uses a single v5 schema for reads, writes and
lockfile backups in journals. During alpha we have no known installations
that require the old formats. The same v5 record supports files, CSS and
JSON ownership. A new disk format would add no capability here. Historical
consumer checks still exercise public declarations and plugins using v5 data.

## Foundations review before 1.0

Regpick 0.78.0 is the reference for this review. Compare its [lockfile rules](/roadmap/#review-the-lockfile-diff) with Regpick 0.89.0. The following
experiments used disposable copies. They made no changes to published formats.

A writer that always chose v5 passed all 1,113 tests after the expected output
version changed in four test files. Rejecting older formats on input had a
different effect. Even the first installation used a v2 placeholder for an
absent lockfile. A strict reader refused to read its own journal. After
correcting the placeholder and the journal check, 64 tests still failed,
including interrupted writes and concurrent edits. Those cases must continue
to protect the same behavior if their fixtures change.

The 0.89.0 reader accepts v3 through v5 because the 0.78.0 writer can produce all three formats. It no longer converts v1 to v2 in memory. A journal containing a retired backup format stops recovery before file restoration. Preserve that journal and use the original CLI. See the [migration steps](/roadmap/#migrate-a-v1-or-v2-lockfile).

Regpick 0.89.0 maps a missing file to a null snapshot. The planner
receives empty ownership records in that case. It never picks a storage
version. Add and update approvals include the SHA-256 of the original bytes
or null for absence. Creating an empty file or changing only whitespace
invalidates a previous approval. Generate a fresh plan before retrying.

The writer validates the serialized v5 lockfile before publishing the journal.
It hashes and writes the same bytes. Introducing v6 would require stronger
guarantees about record identity or ownership.

The 0.78.0 audit found three versioned plugin kinds and four unversioned
configuration hooks. Source and file transforms use protocol 1. Resources use
protocol 2. These numbers identify different contracts. Removing all protocol
1 extensions would also remove the current source and transform helpers.

Regpick 0.89.0 accepts source, file-transform and package-manager v1
plus resource v2. Internal registry adapters still read built-in formats.
The [migration guide](/configuration_reference/#migrate-unversioned-plugins)
covers removed callbacks, path selection and custom managers.

Run `npm run --silent audit:foundations` after installing the repository
dependencies to inspect direct imports, module sizes and version references.
The 0.78.0 source graph includes 201 TypeScript files outside tests and 989 distinct
file-to-file edges. Three files are used only by schema generation and tests.
The audit found no file cycles.

## Architecture and API audit for 0.75.0

Regpick 0.75.0 contains 202 production TypeScript files across
13 directories and 15 files at the root of `src` (included in the total).
The import graph has no file-level cycles, including type-only imports.
The directory rules previously left root files unchecked. Each root file
now has an explicit list of allowed dependencies. For example, importing
`write.ts` from `config.ts` fails the architecture test.

The same check for filesystem, network and process adapters now starts at
every release review module as well as every engine module. The CLI adapter
`reviewProjects.ts` can read reports. The evaluator in `regpick/review`
works with the supplied data.

The candidate retains all 25 runtime exports and 69 type-only exports
from 0.72.0 across four entry points. All three JSON schemas match.
The 0.59.0 comparison alone could miss removal of the four types added
in 0.60.0. The installed package test now checks both published versions.
In the JSON output of `npm run --silent audit:api`, the top-level comparison
still uses 0.59.0. The `recent` field contains the 0.72.0 comparison.

In isolated copies, the checks rejected a removed `ResourceTestCase` export,
a writer import in the configuration entry point and a `node:fs` import in
the review entry point. The checks cover literal imports and structural
types. The [proposed 1.x commitments](/roadmap/#define-the-public-api)
still leave the plugin and write APIs experimental.

## Architecture and API audit for 0.60.0

Regpick keeps one package with four JavaScript entry points. The audit found
no file-level import cycles across 189 production TypeScript files. The
planner and writer remain separate. The project reader cannot import the
writer, journal or package executor through the checked dependency graph.

Two gaps affected the release checks. Six of the thirteen source directories
had explicit rules for direct imports. All thirteen now have rules, and a
new directory needs its own rule. The engine check starts at every engine
file. SDK source files may import only SDK files. Imports through the package's
own name would bypass the local graph, so the tests reject them.

The previous package check compared the current JavaScript exports with
the current declarations. Removing a name from both could pass. The new
audit compares the built declarations against a checksum-verified copy of
0.59.0 and requires the three published JSON schemas to match.

| Entry point | Runtime exports | Type-only exports in 0.59 → 0.60 | Added types |
| --- | ---: | ---: | --- |
| `regpick` | 3 | 38 → 41 | `DoctorOptions`, `ValidationOptions`, `ProjectDisplayOptions` |
| `regpick/plugin` | 7 | 8 → 9 | `ResourceTestCase` |
| `regpick/write` | 1 | 4 → 4 | None |
| `regpick/review` | 14 | 15 → 15 | None |

Run these checks at the repository root with Node.js 24 and tar.

```bash
npm run build
npm run --silent audit:api
npm test -- src/__tests__/architecture.test.ts src/sdk/__tests__/contract.test.ts
npm run test:package
```

The audit prints JSON with the retained names and additions per entry point.
It checks whether replacements for existing functions accept their previous
signatures and compares type aliases in both directions. The TypeScript
fixture specializes generic project methods by operation because TypeScript
can reject a direct comparison even between two copies of the same generic
interface. The package test repeats the audit outside the checkout and
checks actual runtime exports against the declarations.

These checks cover static imports and structural types. They cannot establish
behavioral compatibility for every plugin or dynamically constructed import.
The [roadmap](/roadmap/) describes the remaining production trials and
experimental APIs. Recompute plan references after upgrading.

## Project operations

The engine receives prepared components and file snapshots. It calculates
the active dependency graph, asks about conflicting files and recalculates the
graph after a skipped component. The terminal and Node.js API use the same
engine. Only the terminal adapter displays menus.

| Boundary | Responsibility |
| --- | --- |
| `src/engine/review.ts` and `src/domain/updateChanges.ts` | Select active components and apply answers without project I/O. |
| `src/domain/resources.ts` | Index file, CSS variable, JSON property and package requirements before and after each operation. |
| `src/workflows/resources.ts` | Prepare the same index and ownership checks for project operations, status and doctor. |
| `src/engine/handlers.ts` | Bind each resource kind to its typed input and decision. |
| `src/engine/executionPlan.ts` | Turn reviewed changes into the operations used by approval, execution and recovery. |
| `src/engine/resourcePlan.ts` | Collect reviewed file writes, check removals and combine package decisions in request order. |
| `src/engine/ownership.ts` | Check exclusive file ownership and collisions between files and shared declarations. |
| `src/engine/css.ts` | Decide whether owners agree on a value and which edits the local declaration permits. |
| `src/integrations/stylesheet.ts` | Locate declarations with PostCSS and apply precise source edits in memory. |
| `src/engine/tracking.ts` | Classify evidence from file hashes and Git, then produce metadata-only changes for verified components. |
| `src/domain/removePlan.ts` and `src/project/remove.ts` | Check dependents and identify safe deletions using the current project snapshot. |
| `src/project` | Read registry and project inputs, prepare package commands, replay answers and compute the plan digest. |
| `src/integrations/shadcn` | Interpret namespaced items, imports and file variants, including evidence from Git. |
| `src/interfaces/cli` | Ask the user for selections, answers and approval. |
| `src/projectApi.ts` and `src/project/contract.ts` | Validate public requests and expose drafts, ready plans and read-only previews. |
| `src/write.ts` | Decode the SDK reference and consent and return a public receipt. |
| `src/application` | Choose recovery policy, replay SDK requests and dispatch approved operations to the writers. |
| `src/transactions` | Own the locked write session, coordinate the journal and recover interrupted writes. |
| `src/writer` | Recheck operation-specific evidence and commit the approved changes. |
| `src/configuration` | Discover and decode configuration, load versioned plugins and identify the effective configuration for approval. |
| `src/review` | Validate summaries, evaluate release policy and render reports independently of consumer projects. |

The [project API](/commands_stories/#resolve-and-apply-an-update) exports
`openProject` from `regpick` and `openWriter` from `regpick/write`.
Both call `src/project/operations.ts` to prepare an operation. The reader
returns a view, package execution details and a reference for a ready plan.
The writer rechecks this reference under the lock. File contents, destinations
and commands come from the rebuilt operation. The CLI and SDK share the same
state and recovery format.

| Operation | Inputs bound to approval | Write path |
| --- | --- | --- |
| `add`, `update` | Selected graph, inputs, file decisions, package commands and previous state | Guarded file changes and lockfile, followed by approved package commands. |
| `track` | Resolved Git commit when requested, hashes of working files and originals, verification results and previous state | Save verified bases and conditionally write the lockfile. Source files stay untouched. |
| `remove` | Explicit selection, previous lockfile, proposed state and inspected file actions | Journal file deletions and any CSS or JSON edits, then update the lockfile. |

### Planning and conflict decisions

The CLI and Node.js client use the same add and update previews. The
terminal supplies selections, shows diffs and asks for consent. Project
code owns the snapshot, the active dependency graph and the decisions
that contribute to an approval.

| Stage | Responsibility |
| --- | --- |
| `src/project/add.ts` | Read target snapshots once, apply the overwrite policy and recalculate dependencies after skips. An add preview stops before package command preparation. |
| `src/project/update.ts` | Load installed roots and their dependencies, then open a review for the selected roots. |
| `src/project/installation.ts` | Bind the scope, file answers, document changes and plan ID to one snapshot. Candidate previews stop before command preparation and have no plan ID. |
| `src/project/updateReview.ts` | Process individual and grouped file answers. After a document owner is skipped, discard previous document answers and ask again for the remaining owners. |
| `src/project/replay.ts` | Rebuild a draft from the current project, verify the draft ID and apply answers through the same review used by the CLI. |

For example, choosing the registry version of two conflicting files as a
group in the CLI yields the same update plan ID as answering both questions
through `openProject().resolve()` on the same inputs. A duplicate answer or
an answer for a component removed from scope stops the review. If a
previously approved answer no longer applies, the writer returns `stale`.

### Write sessions

The CLI asks for selections and decisions during a command. The SDK supplies
a reviewed reference and explicit consent. Both paths acquire the same
project lock before rebuilding the operation. Only `src/application/apply.ts`
calls the component writers. A plan ID establishes equality with a previous
review. It cannot grant permission to run a package manager.

Project planning passes the resolved outside-project write policy to the
application. The writer needs no access to the configuration service.
Only `src/application/apply.ts` imports the package executor. With consent,
it binds the project directory and planned arguments to a lazy Effect.
The transaction runs it after committing and verifying the lockfile.

| Decision when the plan requires packages | Result |
| --- | --- |
| Approve the install | Commit files and lockfile, then run the planned commands. |
| Decline during an ordinary CLI installation | Warn, commit the project and skip package installation. |
| Decline with `--expect-plan` or deny in the SDK | Stop before saving originals or creating a journal. |

An offline plan carries no executable commands. Denying package installation
still permits its project changes. The SDK reports the deferred installation.

| Request with a pending journal | Behavior before planning |
| --- | --- |
| SDK apply | Return `recovery_required` without attempting recovery. |
| CLI tracking, guided or previously approved update, settings change or shadcn pack | Stop and preserve the journal. |
| Ordinary CLI add, update, remove, init or native pack | Attempt recovery under the lock. Stop if the journal is unreadable or recovery fails. |

Read-only previews skip the write session. A second writer cannot recover
a live transaction. A journal that appears while the user is confirming
changes stops the component writer before it saves originals. The journal
service also requires an unused destination when publishing a new journal.

The architecture tests walk imports, including type-only edges. They keep
planning separate from the writers and reject terminal dependencies in
the application, transaction, planning, writing and release review modules.

### Project state and persistence

The planner uses `ProjectState` and `InstalledComponent` in
`src/domain/models/state.ts`. The lockfile adapter decodes v5,
retains extension fields and supplies the hash of the original bytes separately.
An absent lockfile has a null hash. An absent dependency list means there
is no evidence, while an empty list records that there are no dependencies.
The writer validates the v5 serialization before committing. The journal
has a separate schema and can restore the original lockfile bytes during
rollback. See [lockfile migration](/roadmap/#review-the-lockfile-diff).

## Resource ownership

The component graph answers which components an operation needs. The
resource index answers who depends on each file, declaration and package.
For example, updating only `card` may change the shared radius used by
`button`. Even if `button` is excluded, its requirement still applies.

The internal `Resource` union has four cases. Each records previous and
proposed requirements with stable lockfile keys, including keys such as
`button#2` when two registries supply the same name. The index is derived
in memory. The lockfile remains the only persisted ownership record.

| Resource | Identity | Decision |
| --- | --- | --- |
| `file` | Logical target path, checked against the resolved filesystem location | Only one owner can claim the entire file. A single operation cannot transfer it to another component. |
| `css-variable` | Stylesheet, selector and custom property name | Owners must agree on one value. A whole-file owner blocks fragment edits. |
| `json-property` | Allowed JSON path and object pointer | All owners must agree on one scalar. An owner cannot also claim the parent object or the whole file. |
| `package` | Package name or standalone source specifier | Resolve the combined version constraints. Runtime requirements take priority over development requirements. Dropping the last requirement leaves the installed package alone. |

The filesystem adapter resolves each distinct path for the ownership check.
The engine compares those destinations against both snapshots, including
aliases. The document planner reads files with affected claims. The package
planner checks the dependency closure of the selection against every retained
requirement for those packages. These are separate decisions. Releasing a CSS
variable does not grant permission to remove the stylesheet or run a package
manager.

The model stays internal while these policies evolve. A trusted source or
transform extension supplies input to planning. It cannot grant permissions
through the resource index. See `src/domain/__tests__/resources.test.ts`
and `src/engine/__tests__/ownership.test.ts` for boundary cases.

## Resource handlers

A `ResourceHandler` is a synchronous function inside the engine. It takes one
indexed resource and the evidence collected by the host. The static table in
`src/engine/handlers.ts` covers every member of the `Resource` union. TypeScript
checks that the evidence and decision match the resource kind.

| Handler | Evidence | Possible decisions |
| --- | --- | --- |
| `file` | Reviewed file action and owner, or an explicit removal request with the current hash | Write the reviewed bytes, preserve the file, report a missing file or delete an intact file after its final owner leaves. |
| `css-variable` | Local declaration, including its original spelling and priority, or evidence that it is absent | Keep, share, insert, replace or release a declaration, or report a conflict. |
| `json-property` | Local scalar and raw source text, or evidence that the property is missing | Share, preserve, insert, replace or release a value, or report a conflict. |
| `package` | Declared versions, normalized sources and the sets of packages to check and install | Keep the current declaration, request an installation or report a version issue. |

For a merged file the handler checks the incoming hash against the proposed
owner and returns the merged content. Approval hashes the same write that the
writer will consume. The lockfile keeps the upstream hash for the next merge.
An update that drops a file from the registry cannot request deletion. On
`remove`, the host verifies the physical path and repeats the inspection before
committing. A local edit invalidates an earlier deletion approval.

The host resolves paths, validates ownership across resources, groups CSS and JSON
claims before reading documents and prepares package commands. It retains
control of permissions, journaling and recovery. Handlers receive data only.
They are internal to Regpick.

### Resource definitions

Regpick 0.44.0 adds experimental [resource definitions](/configuration_reference/#resource-definitions)
to `regpick/plugin`. Use a definition for a new registry concept that maps to
existing JSON properties or CSS variables. For example, a spacing token can
appear in both formats without adding another writer.

1. The project loads trusted definitions and rejects duplicate names.
2. `src/registry/resources.ts` resolves native declarations after reference
   aliases and duplicate item checks. It validates a nonempty result and
   discards the original input. The planning layer receives ordinary claims.
3. `validate` and the consumer use the same grouping and conflict rules.
   The consumer also checks existing files, allowed paths and local values.
4. Approval covers extension identity and the resolved claims. The lockfile
   records the standard CSS and JSON evidence. Recovery uses the journal
   without calling a resolver. There is no plugin-specific state to replay.

Run `npm test -- resourcePlugin` for the external module example, invalid
outputs, stale approvals, shared ownership and an interrupted write.
Project code can still use Node.js directly. The API limits the instructions
Regpick accepts and provides no process isolation.

To introduce a new physical resource kind, define its identity and claims in
`src/domain/resources.ts`, add its evidence and decision to the handler table
and test the policy in isolation. Then connect the host to the relevant
project operations. If a new operation writes data, cover approval, replay,
local edits and recovery before enabling it.

### Resource contract tests

Run `npm test -- resourceContract` to exercise the handler table and a mixed
project. The two suites require a fixture for every kind in the `Resource`
union, so the type checker flags a missing case when a new kind is added.

- `src/engine/__tests__/resourceContract.test.ts` replays seven transitions
  for each handler, including clean and conflicting updates. It checks the decision and verifies that the resource
  and evidence stay unchanged, including maps and sets.
- `src/__tests__/e2e/resourceContract.e2e.test.ts` combines a shadcn file
  and CSS declaration with a native JSON property and package requirement.
  Changing any reviewed input invalidates the entire operation. Declining
  packages leaves all four targets untouched. A local package manager
  records the files and lockfile it sees so the test can check commit order.

The recovery test interrupts an offline update after replacing the lockfile.
It compares the restored project files byte for byte and checks every field
of the decoded lockfile. Serializing the lockfile can change key order. Package
manager side effects remain outside the scope of automatic recovery.

The format-specific handler tests live in `src/engine/__tests__/handlers.test.ts`.
The packed consumer test also checks that a JSON null survives until the
final owner releases it.

## Execution plans

A resource handler decides what should happen to one resource. The engine
then builds an internal `ExecutionPlan` for the whole command. For example,
two declaration changes in one stylesheet produce a single file replacement.
An unchanged stylesheet still contributes a hash that the writer must verify.

| `ResourceOperation` | What the host checks | What the writer can do |
| --- | --- | --- |
| `check` | Resolved destination and previous hash | Verify that the reviewed input is still current. |
| `write` | Destination, previous hash and planned content | Write one file and record its expected result for recovery. |
| `delete` | Explicit removal, resolved destination, previous hash and permissions | Remove one intact file and keep its recovery record. |
| `install` | Selected manager, exact arguments and separate package consent | Run the approved commands after committing the lockfile. |

The SDK returns a reference and the package command preview. The internal
plan stays in memory. Applying a reference rebuilds the plan under the project
lock and compares its digest with the approval. The terminal can also decline
package installation on an ordinary install. A reviewed update that requires
packages stops if permission is missing.

Installations and removals share the journal writer in
`src/transactions/commit.ts`. On removal, document writes precede file
deletions. Only deletions produce a null after-hash. Replacing a stylesheet
with an empty string produces the SHA-256 of an empty file. Tracking allows
only check operations on project sources and uses its existing metadata-only
commit path. These constraints are covered by
`src/engine/__tests__/executionPlan.test.ts` and the workflow tests.

### Recovery after an interrupted write

`src/transactions/recover.ts` selects the recovery action once under the
project lock. It uses the same Effect services as the writer. The journal
service owns backup storage and verifies the operation ID and the digest
of the exact journal bytes.

| Last completed step | Action on retry |
| --- | --- |
| `write_journal` | Check all rollback targets, restore backups and remove files created by the transaction. The original lockfile state must still be present. |
| `commit_files` | Roll back files. If the planned lockfile is present, restore the previous bytes or remove the newly created lockfile. A retry accepts an already restored lockfile. |
| `commit_lockfile` | Keep committed changes. Warn if dependency installation may be incomplete. |
| `reconcile_deps` | Keep committed changes and clean up the journal. |

Recovery checks the journal revision and lockfile again between restoring
backups and deleting new files, and before reverting a lockfile. A mismatch
stops the next phase and preserves the journal for inspection. Earlier
file changes may already have completed. Each file still has its own
content check. These checks do not make a multi-file rollback atomic.
See `src/transactions/__tests__/recover.test.ts` for failures injected
between phases and `src/__tests__/e2e/journal.e2e.test.ts` for disk recovery.

## Shared declarations

Regpick treats a [CSS variable](/commands_stories/#shared-css-variables)
as a resource inside a file. The shadcn adapter maps light and dark tokens to
`:root` and `.dark`, and resolves the stylesheet from `components.json`.
Regpick 0.45.0 also accepts Tailwind v4 theme tokens in a single
`@theme` or `@theme inline` block. Regpick 0.51.0 and later support a single
`@theme static` block and light or dark selectors directly inside a top-level
`@layer base`. The editor checks uniqueness across the whole stylesheet.
Since 0.56.0 the two theme modifiers can appear together. The editor indexes
only direct declarations and leaves project-owned `@keyframes` blocks intact.
Layer placement and line numbers do not change resource identity. Approval
still covers all bytes of the stylesheet. The engine rejects different logical paths
resolving to the same file before editing shared documents.
Each lockfile component stores its own requirements and whether Regpick
created the corresponding declarations. Version 4 makes older writers stop
before they can drop that information.

The engine compares the old and proposed sets of owners, including owners
outside the selected update. A new owner can share the same value. A different
value requires agreement from every owner. A matching declaration found in
an existing project remains outside Regpick's control. A declaration can only
be deleted when the final requirement goes away and the original text still
matches. Locally edited declarations survive removal.

`src/workflows/documents.ts` reads each affected document once during planning.
The editor records source offsets, preserving unrelated bytes, comments,
line endings and a UTF-8 byte order mark. The writer rechecks the full file
hash and uses one conditional replacement and one backup per changed document.
A removal journal can contain both deletions and document replacements.
Only the former have a null after-hash. Recovery restores both through the
same journal. The review summary counts physical writes and omits individual values.

This is an internal operation. Sources, transforms and resource definitions remain independent
of the journal, deletion rules and write permissions. A future resource type
will need its own evidence for safe adoption, replacement and release before
it can use this write path. The lifecycle tests live in
`src/__tests__/e2e/cssVariables.e2e.test.ts`.

## JSON properties

[Shared JSON properties](/registry_format/#shared-json-properties) use the
same ownership rules as CSS. The shared policy in `src/engine/members.ts`
decides whether an incoming value can replace the existing one. The JSON
handler supplies scalar equality and an exact serialized representation.
For example, `8` and `8.0` compare equal as numbers. The latter counts as a
local edit to a value that Regpick wrote as `8`.

The host checks `install.jsonTargets` before reading the requested document.
`src/integrations/jsonDocument.ts` finds offsets in an immutable parse tree,
checks for duplicate keys and combines adjacent deletions. The project
writer receives one checked replacement per document. The approval digest
includes the original and proposed hashes, so even an edit to an unrelated
property invalidates an approval.

CSS and JSON handlers return the same internal `MemberDecision` type. Only
`create` and `replace` carry serialized content. The host calls `set("null")`
for a JSON null and `remove()` for an explicit deletion. Other actions leave
the document unchanged. The public review projects only the location, action,
owners and an optional diff. The writer never receives raw handler decisions.

Lockfile version 5 records both JSON and CSS claims. Regpick 0.89.0
keeps version 5 when the last owner leaves. See `src/__tests__/e2e/jsonProperties.e2e.test.ts` for combined
updates, interrupted writes and recovery.

## Where a change belongs

| Concern | Source | Test the change with |
| --- | --- | --- |
| Command options, help and shell completion | `src/interfaces/cli/options.ts`, `help.ts`, `completion.ts` | `src/interfaces/cli/__tests__/parser.test.ts` and `src/__tests__/e2e/completion.e2e.test.ts` |
| Command selection and project arguments | `src/interfaces/cli/parser.ts`, `projectArgs.ts` | `src/interfaces/cli/__tests__/parser.test.ts` |
| Command results and terminal or JSON output | `src/domain/models/results.ts`, `src/interfaces/cli/output.ts` | `src/__tests__/e2e/json.e2e.test.ts` |
| Preview and inspection results | `src/domain/models/preview.ts`, `inspection.ts`, `resultFields.ts`, `src/domain/previewFiles.ts` | `src/__tests__/readiness.test.ts` and the CLI result schema tests |
| Review evidence, decisions and Markdown | `src/review/evidence.ts`, `readiness.ts`, `readinessMarkdown.ts` | `src/__tests__/review.test.ts` and `src/__tests__/e2e/review.e2e.test.ts` |
| CLI exit codes | `src/interfaces/cli/outcome.ts` | `src/interfaces/cli/__tests__/outcome.test.ts` and the JSON and review end-to-end tests |
| Programmatic plans and inspections | `src/sdk/client.ts`, `src/client.ts`, `src/query.ts` | `src/__tests__/e2e/client.e2e.test.ts` and `npm run test:package` |
| Configuration defaults and validation | `src/domain/configModel.ts`, `src/configuration` | `npm run schema:generate` and the configuration tests |
| Plugin contracts | `src/sdk` | `npm run typecheck` and the plugin tests |
| Dependency ordering, output policy, selection and tracking | `src/domain` | `src/domain/__tests__` |
| Registry formats, source selection and adapters | `src/domain/registryModel.ts`, `src/registry` | `npm run schema:generate` and `src/registry/__tests__` |
| Operation policy and write coordination | `src/application`, `src/transactions` | `src/application/__tests__`, `src/__tests__/e2e/concurrency.e2e.test.ts` |
| Resource planning and command workflows | `src/engine`, `src/workflows` | `src/engine/__tests__`, `src/workflows/__tests__` |
| File operations, HTTP, recovery and package managers | `src/execution` | `src/execution` tests and `npm run test:integration` |

The parser resolves the project directory once. The option definitions supply
the accepted flags for each command, the preview triggers and the subcommand
exclusions used by Bash and Zsh. For example, `--check` puts `update` in
preview mode. On `conflicts` it controls the exit code. The parser rejects
a request for JSON on an operation that would modify the project.

`output.ts` dispatches the result to the terminal or JSON stream. Inside
`src/interfaces/cli`, `checks.ts` presents project and registry checks,
`preview.ts` renders installation previews and shared document changes, and
`track.ts` and `remove.ts` reuse their plan displays before confirmation.
The JSON path serializes the original values before any terminal formatting.

Both `src/index.ts` and `src/project/runtime.ts` provide `ProjectLive`,
which combines the Node.js filesystem adapter and `LockfileReader`. Only
`withWriteSession` supplies `LockfileWriter` and the journal service under
the project lock. Both services use the v5 schema.

`src/bootstrap.ts` connects the terminal to the project operations.
`src/project/read.ts` handles inspection, registry queries and previews for
both the CLI and the Node.js client. The CLI can pass callbacks to choose a
source, select components or report extra merge bases. The workflows have
no dependency on terminal rendering or prompts.

The list, inspection and preview workflows return a typed `CommandResult`.
The CLI renders the same result for a terminal or serializes it as JSON. It
chooses the exit code separately so a failed project check or a pending update
retains its detailed result. Only explicit diff requests add patch text to the
preview. The JSON renderer never serializes a raw installation plan.

The pure `commandOutcome` function maps the command intent and completed result
to an exit code and, when needed, a diagnostic reason. Request failures take
the CLI error path and exit 1. End-to-end tests compare terminal and JSON exit
codes on the same fixtures and check the JSON payload against the Node.js
reader. Multi-project review has its own report format and passes a verdict
to the same exit policy.

`src/query.ts` validates method inputs and constructs only inspection or preview
requests. The Node.js clients use the project services directly. Their
dependency graphs exclude terminal prompts, CLI rendering and writers.
Both clients use `src/interfaces/result.ts` to add the schema version and
expose only public error fields. In JSON mode the CLI rejects unexpected
interactive choices through its own prompt service.

`npm run schema:generate` emits the configuration, registry and CLI result
schemas. `src/registry/jsonSchema.ts` uses the manifest decoder's field
definitions and adds rules for inline components, references and file sources.
The [registry schema](/registry_format/#check-a-manifest-in-your-editor) is
checked against the example registries and output from `pack`.

In `src/domain/models`, `preview.ts` defines add and update results,
`inspection.ts` defines status and doctor results and `resultFields.ts`
holds shared fields. `results.ts` assembles the command union.
`src/interfaces/cli/resultSchema.ts` adds the version field, help
response and application error codes. End-to-end tests check real stdout
against the published `regpick.result.schema.json` with Ajv. Effect Codegen
also generates the standalone `RegpickResult` union in `src/sdk/results.generated.ts`.
The consumer type tests compile this union without installing Effect. Formatting
CLI output uses type-only imports. Review validates incoming results at runtime.

The preview producer and Review use `countPreviewFiles` to count the same
actions. A merge counts as a modification. Detaching a file adds no write.
Review rejects a mismatch between the counters and the actions before it
can report a candidate as ready.

In `src/review/summary.ts`, Effect Schema checks each incoming update and
doctor result once per collection. Keeping the original fields lets Review
detect unexpected revisions on retained dependencies. The local
`reviewProvenance` helper decodes only the origins it returns to remove
undeclared fields. Shared reports include plugin digests computed once per
distinct plugin within a project.

Versions 1–3 include compiler failures in the update outcome. Version 4
records the compiler result separately so that file conflicts stay visible.
The CLI validates each incoming v4 report while it can identify the roster
row. The public evaluator validates reports supplied by its caller. Both
paths use the same decision logic and render Markdown only on request.

Run `node scripts/benchmark-review.mjs` after building to measure collection
separately from roster evaluation and rendering. With 10,000 synthetic
components sharing one plugin, local `summarizeReadiness` time fell from
127.60 ms at `7c01266` to 33.17 ms on Node.js 24.22.3. These are medians
of nine runs after three warm-ups. Each component had one TypeScript file
and a portable original. The measurement excludes disk access and compilation.

The 0.89.0 SDK exports `PluginConfig`, `PackageManagerPlugin` and
`RegpickPlugin` as types from `regpick`. File transforms receive `TransformInput`
from `regpick/plugin`.
Type tests compare `RegpickConfigInput` and `RegpickConfig` with the schema's
input and output types, and `PluginConfig` with the resolved configuration
after module resolution. The CLI owns validation and defaults.

The `init` workflow asks `InitConfigPort` for the local destination and a deferred
write. Discovery skips parent configurations and does not execute the existing
file. The write stays bound to the path shown in the prompt. When the path was
absent, exclusive creation protects a file created by another process in the meantime.

## Services by command

The CLI adds a prompt service to the shared project layer. Each operation
loads its own registry and configuration services when it needs them.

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
Regpick 0.89.0 also checks that each reachable installed component
has a recorded dependency list. A retained version can have different edges
from the latest manifest. Its missing list cannot be inferred from that manifest.
A record without a registry makes ownership of its name ambiguous across
sources. The planner [stops affected changes](/commands_stories/#verify-a-dependency-kept-by-an-exclusion)
and keeps unrelated selections available.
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
2. **Read the project.** `src/execution/fs/targets.ts` checks destinations, including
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
   `src/transactions/commit.ts` rechecks the project snapshot, writes
   the journal and backs up existing project files. The file writer checks
   the destination and current hash immediately before replacement. The
   workflow checks the lockfile again, replaces it and verifies the published
   bytes before running approved package commands. It checks the lockfile
   again after those commands and before clearing the journal.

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

At the next ordinary CLI write command, `src/transactions/recover.ts` checks
`.regpick-journal.json` before starting new work.

| Last completed step | Required lockfile state | Next action |
| --- | --- | --- |
| `write_journal` | Original bytes or original absence | Check the entire rollback, then restore overwritten or deleted files and remove newly created files. |
| `commit_files` | Original state or exact planned bytes | Check the entire rollback and restore files. Restore the original lockfile state if needed. |
| `commit_lockfile` | Exact planned bytes | Keep committed files and lock records. Warn if dependency installation may be incomplete. |
| `reconcile_deps` | Exact planned bytes | Clear the remaining journal. |

Before changing the first file, recovery checks every rollback destination,
the checksums of the files it would remove and the backups it needs to
restore. A file already in its original state needs no backup. Two entries
that resolve to the same destination stop recovery. For example, if the
last generated file contains local edits, the first overwritten file
remains untouched until you resolve the conflict.

Regpick checks each destination again when it acts on it. If an editor
changes a later file during rollback, earlier files may already be restored.
Keep the journal and backups, copy your local edits to a separate location
and compare the checkout with a verified checkpoint. Retry only after
reconciling the changed files and lockfile. Regpick skips originals already
restored on the previous attempt.

Within a running command, Regpick compares the journal ID and a hash of the
bytes it read or published before advancing a step or starting cleanup.
Even a formatting change can stop the command. The hash is held in memory.
After a restart, the CLI validates the journal on disk and checks it against
the project. Preserve any journal you suspect was modified for manual review.

A failed rollback leaves the journal in place and stops the command. Regpick
keeps private copies of overwritten project files and the original lockfile
in the system temporary directory until cleanup. Retry from the same project
with the same temporary directory.

Regpick 0.89.0 validates the same transaction format on write and recovery. Each new file must have exactly one checksum. Missing or extra hash entries, duplicate file names and unknown steps stop recovery before rollback or cleanup.
The four steps are `write_journal`, `commit_files`, `commit_lockfile` and,
when installing packages, `reconcile_deps`. Finish pending operations with
the CLI that started them. Older CLIs cannot read the new transaction marker.

Journals record the planned lockfile hash and either the original hash or an
explicit indication that the lockfile was absent.
Before a full rollback, Regpick checks the current lockfile against both hashes.
If the original is already in place, recovery skips the rewrite. If the planned
replacement is in place, Regpick verifies the backup checksum and compares its
decoded contents with the journal before touching project files. It restores
the original bytes, preserving key order, whitespace and the lockfile version.
A missing or corrupt copy stops recovery when that copy is needed. A third
version, even a formatting-only edit, also stops recovery. Back up your work
and review the journal before retrying.

If the project started without a lockfile, rollback removes the first lockfile
only if its bytes still match the interrupted write.

Regpick refuses to delete files without checksums. External files and package manager operations require manual review.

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

### Unsupported recovery journal

A backup in a journal must be v5 even when the current lockfile is already v5.
Regpick 0.89.0 requires `currentStep` to be `transaction`. A journal
from 0.78.0 can have `currentStep` set to `write_journal` even after the
component files have been committed. This older marker stops recovery.
The same string remains valid in `lastCompletedStep` for a new transaction.

Keep the original project path and temporary directory. Save a separate
copy of the project, journal and backups. Use the exact CLI that began the
operation to [recover the interrupted write](/how_to/#recover-after-an-interrupted-write).
For example, after a 0.78.0 installation stops just after replacing the
lockfile, use 0.78.0 to recover before upgrading. Compare the restored files
and lockfile with your checkpoint. Changing the marker by hand can lead to
an incorrect rollback. If the original CLI cannot recover, preserve the
failed checkout and restore a verified checkpoint in another directory.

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

For a local comparison, extract a trusted earlier package under the repository
so its CLI can use the installed dependencies. The following commands assume
a clean benchmark directory and the dependencies installed by `npm ci`.

```bash
mkdir dist-preview
curl -fsSL https://registry.npmjs.org/regpick/-/regpick-0.76.0.tgz -o dist-preview/baseline.tgz
echo '376a935c3a9834141808fc943eb7e138bffef156ff2f3f0c7439c123c40fed92  dist-preview/baseline.tgz' | shasum -a 256 -c - &&
  tar -xzf dist-preview/baseline.tgz -C dist-preview
npm run --silent benchmark:registry -- --local --workspace --size=1000 --runs=5 \
  --compare dist-preview/package/bin/regpick.js \
  --max-regression=25 --max-rss-regression=20 --json > results.json
```

`--local` skips HTTP. The two CLIs alternate on the same fixtures. A difference
in exit status or plan contents fails the comparison. Each CLI must produce
a valid, repeatable plan ID for each available update. Approval inputs can
change between releases, so the digest is checked within each CLI. The
version string from `--version` is excluded. Each row reports median
elapsed time and the median of individual CLI processes' peak resident memory
in MiB. The parent process and fixture setup are excluded. Both percentage
limits require a local comparison with at least three runs. These initial
thresholds flag rows for investigation. Repeat a failure on an idle machine
before attributing it to a code change.

`--workspace` adds a nested TypeScript application using two registries.
All components receive an upstream change and every tenth file has a local
edit on another line. The benchmark checks the merge count, conflicts and
unchanged lockfile. It then repeats the preview with ten transforms that scan
each file and finally enables TypeScript checking. Add `--pnpm` with pnpm
10.34.10 on PATH to link a second package offline. Its type declaration
requires both the local label and the incoming value in a consumer of the
first merged file.

### Large project measurements for the 0.77 candidate

These are synthetic macOS arm64 results with Node.js 24.22.3. Each cell shows
the median of three runs in milliseconds, from 0.76.0 to the candidate.
Both used the checkout's dependencies. All compared JSON results matched.
The workspace rows used `--workspace` without pnpm.

| Operation | 1,000 | 5,000 | 10,000 | Candidate peak RSS at 10,000 (MiB) |
| --- | ---: | ---: | ---: | ---: |
| `list` | 128 → 124 | 148 → 148 | 185 → 186 | 128 |
| `add --dry-run` | 237 → 230 | 601 → 570 | 1,050 → 993 | 272 |
| `update --check` | 311 → 297 | 810 → 779 | 1,453 → 1,375 | 340 |
| `doctor` | 207 → 198 | 587 → 544 | 1,002 → 971 | 171 |
| `validate` | 205 → 196 | 451 → 430 | 708 → 652 | 195 |
| Workspace status | 208 → 201 | 597 → 589 | 1,088 → 1,043 | 163 |
| Merge preview | 496 → 489 | 1,787 → 1,742 | 3,387 → 3,206 | 336 |
| Merge with ten transforms | 574 → 574 | 1,920 → 1,870 | 3,689 → 3,308 | 373 |
| Merge with transforms and TypeScript | 915 → 891 | 2,407 → 2,321 | 4,284 → 4,158 | 480 |

Candidate startup took 86–89 ms across these batches. In a separate pnpm
run at 1,000 components, the final typechecked preview took 955 → 930 ms.
Small differences can reflect run-to-run variation. These files are short
and share a single original. Measure your own application before estimating
CI capacity.

A separate [Linux CI run](https://github.com/akariworks-dev/regpick/actions/runs/49550637038)
used pnpm and five runs per CLI. For 10,000 components, the typechecked merge
with ten transforms took 4,455 → 4,338 ms and peak RSS was 457 → 432 MiB.
At 1,000 components, `update --check` took 298 → 315 ms and peak RSS rose
from 112 to 126 MiB. All three sizes stayed within the initial limits.

With 1,000 split files and 2 ms simulated response latency, the initial
cache fill took 3,340 ms in one run with 1,001 requests. Subsequent validation
took 285 ms with warm cache and 283 ms offline, both with zero requests.

Run `npm run --silent benchmark:lockfile` for JSON Lines with byte counts
and median times across seven warm reads per fixture. Each read includes
hashing and decoding. All fixtures use v5. The `resources` field identifies
file-only components, components with an additional CSS variable and
components with both a CSS variable and a JSON property.

### Path validation and earlier benchmarks

Within one operation the planner reuses normalized paths and checks shared
ancestor directories once for collisions after collecting all destinations.
A later operation resolves symbolic links again.

Regpick inspects up to eight paths concurrently and checks the results in
input order. It validates all destinations before reading file contents.
The same limit applies when hashing existing files, so eight files can be
in memory at once. Each inspection reads fresh metadata. Writes and recovery
retain their existing sequence.

The following medians include CLI startup on macOS with Node.js 24.22.3.
The 0.59.0 candidate and the published 0.58.0 CLI used the same dependencies.
Each comparison returned identical JSON. These synthetic local results depend
on the filesystem and file sizes. They do not measure network or write speed.

| Command | 5,000 components, 5 runs (0.58 → 0.59) | 10,000 components, 3 runs (0.58 → 0.59) |
| --- | ---: | ---: |
| `list` | 148 → 149 ms | 211 → 209 ms |
| `add --dry-run` | 723 → 514 ms | 1,569 → 956 ms |
| `update --check` | 1,028 → 745 ms | 2,123 → 1,278 ms |
| `doctor` | 804 → 505 ms | 1,424 → 864 ms |
| `validate` | 514 → 388 ms | 865 → 673 ms |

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
