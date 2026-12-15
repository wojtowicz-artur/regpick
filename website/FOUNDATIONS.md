# Regpick foundations audit for 0.79

Reviewed on 15 December 2026 against v0.78.0 (`6f111a6`). The 0.79 work is a
design review. The published CLI still reads compatible v1–v5 state and writes
v3–v5. No reader, recovery path or extension has been disabled by this audit.

## Decision

Use 0.78.0 as a measurement reference. Any pre-1.0 contract may be retired,
including one shipped in 0.78.0. Make a separate decision for each artifact
based on whether the user can reconstruct it. A CI summary is disposable.
A locally edited file, an ownership record or the only copy of a merge base
may be irreplaceable.

**Consolidate writes first.** A single v5 writer passed the entire reference
suite after updating format expectations. Reusing the v5 structure still
allows incomplete historical records. If the intended model requires complete
component identities, explicit dependency evidence and a canonical set of
claims, give it a distinct format identifier. Merely seeing v5 cannot prove
those invariants. Reserve v6 for a real change in meaning.

**Separate recovery from import.** Give absent state an explicit representation
instead of manufacturing a v2 document. Define a versioned recovery record with
a separate decoder for the exact state it can restore. For unsupported journals,
stop before every write, preserve backups and identify the recovery version.
Never bootstrap a fresh project on top of unreadable state.

**Consolidate external extension contracts.** Keep internal adapters private.
Make each externally configured extension declare its identity and protocol.
Move fixtures that simulate interrupted installs to a controlled test provider
before retiring custom package managers. See the [extension decisions](#extension-decisions).

## What was measured

Run `npm run --silent audit:foundations` in the checkout after `npm ci`.
The JSON includes rankings, dependency consumers, locations of format checks
and test references. Counts cover TypeScript in src, including generated code,
comments and internal blank lines. Names under `__tests__` are counted separately.
A graph edge is a distinct local TypeScript target per importer, including
type-only imports and literal dynamic imports found by TypeScript. Computed
module names and external consumers are outside this graph.

| Inventory | Result |
| --- | ---: |
| Source files outside tests | 201 |
| Source lines | 19,259 |
| Test and helper files | 90 |
| Test and helper lines | 17,592 |
| Local edges | 989 |
| File cycles | 0 |
| Files outside CLI and four library entry graphs | 3 |
| Files still unreachable after including schema generation | 0 |
| Files directly referencing Effect | 118 |
| Lines mentioning lockfileVersion | 8 in source, 62 in 19 test files |

The inventory also detected a deliberately introduced two-file import cycle in an isolated copy.
The three generator inputs are `interfaces/cli/resultSchema.ts`,
`interfaces/config/jsonSchema.ts` and `registry/jsonSchema.ts`.
Keep them. The 14 lines containing “legacy” include comments, a parser
option for decorators and still-supported functionality. They cannot measure
removable code. Four historical TypeScript consumer/plugin fixtures account
for 231 lines under scripts. They add no runtime weight. The former
`validate:tebra` shortcut pointed to an absent sibling project and ran
`list`. This audit removes that shortcut. Use `npm run list -- <registry>`.

## Module decisions

The decision applies to the named responsibility in each row. Lines include
the generated SDK file. Cost is relative to the other changes in this table.

| Area | Files / lines | Decision | Next change and acceptance test | Cost |
| --- | ---: | --- | --- | --- |
| Root | 15 / 1,611 | SIMPLIFY | Keep service wiring at the edges. Split bootstrap's 43 imports by command family only when the CLI and SDK produce identical plans. | Medium |
| core | 3 / 152 | KEEP | Preserve error codes and hashing. 97 files import errors. Exercise JSON errors independently of localized text. | Low |
| domain | 36 / 3,470 | REDESIGN | Separate persisted records from validated component identities. Test equal names in two sources and missing dependency evidence. | High |
| engine | 10 / 830 | KEEP | Preserve pure handlers and the before/after ownership index. Verify final-owner deletion and local edits for each resource kind. | Low |
| execution | 27 / 1,704 | REDESIGN | Isolate the journal codec and the absent-state case. Rehearse interrupted first installs, replacement and deletion. | High |
| integrations | 11 / 1,358 | SIMPLIFY | Move historical Regpick import choices to a decoder. Retain tests for aliases, cn dependencies, RSC and Git evidence. | Medium |
| interfaces | 30 / 3,499 | SIMPLIFY | Extract command validation and result presentation by operation. Check stdout, stderr, exit codes and preview purity. | Medium |
| project | 16 / 1,364 | KEEP | Preserve fresh planning under lock. Test reordered plugins, changed configs and stale conflict answers. | Low |
| registry | 12 / 600 | REDESIGN | Split trusted internal readers from the configured extension union. Test inline sources and rejection of unsupported adapters. | Medium |
| review | 8 / 1,253 | SIMPLIFY | Require a declared evidence profile per report. Missing checks must remain incomplete or blocked. | Medium |
| sdk | 7 / 915 | REDESIGN | Narrow the public plugin union and decide which project operations need public types. Compile positive and negative consumer examples. | High |
| workflows | 22 / 2,333 | REPLACE | Replace the historical step vocabulary in the commit protocol after separating recovery. Interrupt each durable transition. | High |
| writer | 4 / 170 | KEEP | Preserve the distinction between tracking metadata and writing sources. Test that tracking cannot run installs or mutate source files. | Low |

Keep one package for now. The engine already has no direct Effect imports,
and the architecture tests constrain transitive I/O. A new package would need
an independent consumer, release lifecycle or demonstrable loading benefit.
Moving files alone would leave the 37 consumers of the state module coupled.

## Cutoff experiments

Six independent builds from the same tag, macOS arm64, Node 24.22.3. Each
variant used the same installed dependencies. Each run executed all 1,113
tests. Failures count affected tests, including failures during fixture setup.
They do not count distinct bugs or estimate engineering days.

| Variant | Passed | Failed | Affected test files |
| --- | ---: | ---: | ---: |
| Unmodified reference | 1,113 | 0 | 0 |
| Write only v5, retain the readers | 1,105 | 8 | 4 |
| Same writer with only output version assertions adjusted | 1,113 | 0 | 0 |
| Write and accept only v5, keep original empty state | 813 | 300 | 41 |
| Same strict reader with corrected empty state and journal check | 1,049 | 64 | 9 |
| Original state handling, reject unversioned extension variants | 1,068 | 45 | 14 |

### Reproduce the variants

Use a fresh disposable checkout at v0.78.0 for each row. Run `npm ci`,
apply just the changes below, then run `npm run build` and
`SKIP_BUILD=1 npm test -- --reporter=json --outputFile=results.json` in a
POSIX shell. For affected file counts, count failed entries in
`testResults`. Vitest's suite count includes nested suites.

1. For the writer, replace the body of `withResourceVersion` in
   `src/domain/changeSet.ts` with `return { ...state, lockfileVersion: 5 };`.
2. For the aligned writer, additionally change expected v3/v4 output to v5
   in `cssVariables`, `jsonProperties`, `remove` and `updates` under
   `src/__tests__/e2e`. Preserve input versions, rejection tests, ownership,
   source, metadata and byte comparisons.
3. For strict reading, start from step 1 with unchanged tests. Replace the
   version union in `src/domain/models/state.ts` with
   `S.Literals([2, 3, 4, 5]).check(S.makeFilter(v => v === 5))`.
   Keeping the wider static type isolates the runtime rejection.
4. For corrected strict reading, additionally change the empty state in
   `src/execution/lockfile/service.ts` and the first-install backup check in
   `JournalSchema` from 2 to 5.
5. For the extension experiment use the reference with no lockfile edits.
   In `RegpickPluginSchema` in `src/domain/configModel.ts`, append
   `.check(S.makeFilter(() => false))` to each of the four unversioned
   type literals below. This tests the configuration boundary only.

The v5 writer also passed the offline CLI lifecycle and the installed archive
suite, including old plugin consumers. In the website demo the first assertion
about v3 failed. Replacing the sole version expectation in the disposable
migration test with 5 let the whole demo pass, including the original checks
for retained ownership and application data. The example text still needs a
rewrite if that format policy ships. These results cover the writer with
compatible readers only.

The current journal service writes an entry before decoding it again on a
step change. An entry the same build cannot read may therefore fail after
source files have already been touched. Add an encode/decode round trip for
each newly emitted journal shape before changing accepted versions.

The first strict reader refused to read its own first-install journal at
`lockfileBackup.lockfileVersion`. Correcting two assumptions recovered 236
tests. The remaining 64 include journal (26), removal (17), concurrency (4),
state files (4), bootstrap (3), upgrades (3), updates (3), CSS (2) and JSON (2).
Replace old setup data in behavioral tests. Keep explicit rejection cases
for retired inputs. Do not delete the interrupted-write cases.

An additional real add with `--offline --yes --no-save-base` against empty
component maps accepted v5 and rejected v1–v4 and a future v6 in the corrected
probe. The rejected project directories retained their original files and bytes.
The diagnostic was a generic FileSystemError. A dedicated unsupported-format
diagnostic is required before shipping a cutoff.

### State and transaction boundaries

The current flow has distinct jobs for persisted component records,
`ResourceIndex` (before/after claims), `ChangeSet` (proposed changes) and
`ExecutionPlan` (private operations). Keep one persistent source of ownership
and derive indexes. Storing both a resource table and a second editable copy
of its owners would require reconciliation. A package requirement can cause
installation but releasing its last owner does not authorize uninstalling it.

A new record must distinguish unknown history from an empty dependency list.
`domain/removePlan.ts` blocks removal when a dependency cannot be ruled out.
A missing hash cannot justify deleting a local file. Preserve these properties
even if all old inputs are rejected. A retained resource's extension fields
need a defined policy when its identity changes.

The journal schema accepts 12 step labels. The current commit path writes
five distinct values to lastCompletedStep. Initial writes use write_journal
or transform_files, followed by commit_files, commit_lockfile and optionally
reconcile_deps. Model these as prepared, files committed, state committed and
dependencies reconciled. Preserve byte hashes, backup permissions, pending
package diagnostics and refusal to overwrite changes made after a crash.
The raw backup decoder in `execution/journal/backups.ts` also uses LockfileSchema.
Changing only the project reader cannot define recovery compatibility.

## Extension decisions

The supported helper protocols are source and file-transform v1, plus resource
v2. They have different responsibilities. Dropping v1 today would discard two
current capabilities. Four additional shapes reach configuration through
`RegpickPlugin` without an apiVersion.

| Configured kind | Decision | Required evidence before removal |
| --- | --- | --- |
| transform | REPLACE with file-transform | Port callbacks from absolute path and full configuration to relative path and component input. Verify order and original hashes. |
| registry-adapter | REMOVE from external configuration | Check private readers that fetch separate files. The source helper expects inline contents and cannot directly replace every adapter. Keep internal adapters. |
| package-manager | REDESIGN | Decide whether custom managers justify a versioned protocol. Preserve built-in npm, pnpm, yarn and bun. Move failure injection in tests first. |
| path-resolver | REMOVE from external configuration if mappings suffice | Compare callbacks with target and alias mappings, including generated paths. Retain containment checks after resolution. |

The loader checks duplicate names only for versioned entries. The approval
identity includes the version only when apiVersion exists. A probe using the
published CLI accepted two identical unversioned transform names and rejected
two identical file-transform names. A no-op implementation change with equal
output retained the unversioned plan ID. Changing just the declared version of
the versioned transform changed its plan ID. This is an identity difference.
It does not demonstrate an unapproved write.

Of the 45 affected tests, 8 exercise concurrency, 8 exercise journals and 7
exercise resource contracts. Move these protections before retiring the old
hooks. Do not broaden public callback access merely to support test doubles.

## CLI, API and reports

The installed package checks found 25 JavaScript values and 69 type-only
exports across four modules. They verified the three schemas and compared
declarations with 0.59.0 and 0.72.0. Use the following as a review queue
before assigning any 1.x guarantee.

| Entry | Values / types | Decision | Breakage to test |
| --- | ---: | --- | --- |
| `regpick` | 3 / 41 | KEEP config and read client. REDESIGN the project facade and exported plugin union. | Reusing an old draft, type narrowing and omitted options. |
| `regpick/plugin` | 7 / 9 | KEEP helper names during the protocol trial. | Duplicate identities, async failures, changed order and invalid return values. |
| `regpick/write` | 1 / 4 | KEEP a separate explicit write capability. | Stale approval, pending operation and independent package consent. |
| `regpick/review` | 14 / 15 | SIMPLIFY collectors by required evidence. | A missing report, an old report or a mismatched candidate cannot pass. |

- `interfaces/cli/parser.ts` (566 lines) already converts preview into a dry
  run. Keep one read-only route with presentation options. Retain the distinct
  exit semantics of check. The 605-line output module combines formatting with
  failure decisions. Extract the exit decision first and test text/JSON parity.
- Keep the 504-line generated SDK result file generated. Change the 478-line
  domain result model and regenerate instead. Keep public review evaluation
  independent of project loading. Keep writes behind explicit consent.
- Use 0.44, 0.59 and 0.72 comparisons as evidence during redesign. When a
  contract is retired, replace the corresponding assertion with a named
  migration or rejection test. Pin the future stable baseline after review.
  The current structural audit skips seven generic exports checked by a
  consumer. A passing declaration comparison alone cannot establish behavior.
- Review v1 describes updates, v2 adds doctor evidence and v3 adds candidate
  revisions. Readiness v4 embeds candidate evidence and adds bases, types
  and provenance. Retire consumers of incomplete artifacts first. Regenerate
  reports for the same candidate. Never convert missing evidence into a pass.
- Recompute plan IDs after any upgrade. Keep CLI JSON schema, lockfile,
  recovery, plugin and review versions independent.

## Dependencies and cost

All 11 direct production dependencies have source references. The 0.78.0
lockfile audit with `npm audit --omit=dev` reported zero advisories at review
time. That command excludes bundled development dependencies. Effect and
the Babel parser are bundled by tsdown and need separate attention.

| Area | Decision |
| --- | --- |
| Effect | KEEP for now. 118 files reference it, including 22/27 execution files and 21/22 workflows. Engine and SDK have zero direct imports. Compare a cancellable operation with errors and finalization before considering removal. |
| Babel parser and types | KEEP parsing for TS, JSX and imports. The moduleSpecifiers chunk in the reference archive is 312,533 bytes, including surrounding code. Preserve lazy loading. |
| unconfig and jiti | SIMPLIFY discovery first. unconfig discovers and merges inputs, jiti evaluates fresh module bytes. Test changed plugin modules in a long-lived client before replacing either. |
| execa, semver, diff | KEEP process arguments, range intersection and three-way merge semantics. Measure alternatives on the existing edge cases. |
| postcss, jsonc-parser, ajv | KEEP document-aware edits and registry validation. Test formatting, unrelated fields and ambiguous declarations. |
| @clack/prompts, picocolors, ansi-regex | KEEP terminal behavior isolated. Compare interactive and noninteractive output before changing dependencies. |

## Order of work

1. Decouple recovery and absence from the public lockfile format. Add
   typed diagnostics for unsupported state and pending journals.
2. Extend the single-writer trial to benchmarks and production pilots. Update
   the v3–v5 walkthrough and exercise both versions in a fresh checkout.
   Check for mixed-version clients rewriting the format on every change.
3. Decide whether strict new records justify v6. Test a fresh checkout,
   two registries with duplicate names, shared claims and interrupted first
   installation on Linux, Windows and macOS. Reject unsupported inputs
   unchanged. An external importer is optional.
4. Narrow extension inputs and retire redundant report consumers. Document
   breaking changes before tagging. Re-run the API, performance and pilot
   checks before freezing any 1.x guarantees.

The probes measured implementation coupling on one platform. They establish
neither real user adoption nor production reliability. No package split,
Effect rewrite or new public data format follows from the counts alone.
