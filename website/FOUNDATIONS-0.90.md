# Regpick 0.90 foundations review

Reviewed on 16 December 2026 against the 0.89 source at `1efa7da`. This is a
development audit. The [0.79 review](FOUNDATIONS.md) records the earlier
experiments. Neither review establishes production reliability.

## What changed

| Source inventory | 0.78 reference | 0.89 candidate | After cleanup |
| --- | ---: | ---: | ---: |
| Production TypeScript files | 201 | 204 | 204 |
| Production lines | 19,259 | 19,536 | 19,535 |
| Local directed imports | 989 | 1,004 | 1,004 |
| Files under test directories | 90 | 91 | 91 |
| Test and helper lines | 17,592 | 18,284 | 18,284 |
| File cycles | 0 | 0 | 0 |

Run `npm run --silent audit:foundations` from the root. The graph includes
types and literal dynamic imports. The CLI and four library roots reach 201
files. The three remaining files supply JSON schemas to the generator.
All 11 runtime dependencies have source consumers. Effect and the Babel
parser are bundled. Babel types and the compiler also support build-time
checks. Vitest uses the pinned Vite installation.

The initial npm audit reported three moderate entries for one nested copy
of semver 7.7.4 under release-it. Production dependencies and the website
had zero findings. Using the same semver 7.8.6 as the root removed the nested
copy. Recheck with `npm audit`, `npm audit --omit=dev` and
`npm audit --prefix website` whenever lockfiles change.

## Internal exports

Run `npm run --silent audit:exports` and
`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`. The latter found
no unused local declarations or parameters. The former follows TypeScript
symbols through named imports and re-exports. It treats namespace and dynamic
module consumers conservatively and protects the four public entry points.
A missing importer is a prompt for source review. It cannot prove a
declaration is dead or detect every computed use.

Of 38 names without direct importers, 16 are generated SDK types used to
describe results. Keep the generator authoritative. Nine additional symbols
have test consumers only, including recovery ports and CLI approval helpers.
Keep those seams while they support failure simulation. Of the 22 remaining
names, remove the unused decoded RegistryFile alias and keep 21 declarations
private to their modules. The active RegistryFile carries optional input
fields and shadcn variants. The generated schemas must remain byte-identical.
Verify packed consumers, including the 0.44, 0.59 and 0.72 fixtures.

## Responsibilities and duplication

- The CLI parser (565 lines) and output formatter (599) are the largest
  handwritten modules. Keep option validation in the parser, rendering in
  output and exit policy in outcome. Require parity tests for new commands.
- Bootstrap has 43 local imports because it wires infrastructure. Keep
  transport choice there. The registry adapter index only re-exports built-in
  readers. Their file, directory, HTTP and shadcn discovery semantics differ.
  Retain the adapters and avoid introducing a second public registry protocol.
- The 99 importers of core/errors.ts share error categories. Keep terminal
  formatting outside that module. The domain state and result models have
  38 and 37 importers respectively. Preserve architecture tests for transitive
  imports of filesystem, network, process and terminal facilities.
- Domain result schemas and generated SDK declarations serve validation and
  dependency-free consumption. Change the schemas once, regenerate and compare
  the output. A project snapshot also serves two distinct purposes. Recovery
  needs exact evidence of absence or the prior serialized state. Planning uses
  ownership records without a storage version. Avoid merging those models.

## Compatibility decisions proposed for 1.0

| Boundary | Recommendation | Reopen when |
| --- | --- | --- |
| Saved state | Read v3–v5, write v5. Keep v1/v2 rejected. | A tested importer preserves edits, claims, original bytes for rollback and unknown fields independently of the current reader. |
| v6 | Defer. Optional names, source and dependency evidence in v5 require explicit checks. | A new invariant needs a distinct on-disk meaning and a migration can establish it without inventing evidence. |
| Recovery | Accept complete transaction journals only. Preserve unsupported journals and backups. | Fault injection covers each commit boundary, concurrent edits, permission loss and exhausted storage. |
| Plugin API | Keep source, transform and package manager v1 and resource v2. | Versioned contract tests demonstrate a concrete incompatibility. |
| Public API | Keep the four entry points, including separate write approval. | The API freeze supplies a tested replacement baseline for every retained consumer. Retire duplicated historical checks individually. |
| Review | Keep v1 for counts, v2 for live updates and v3 for candidates. Require doctor evidence for release decisions. | The last summary-only workflow has a tested replacement. |
| Configuration | Keep both supported stems and package settings. Enforce one standalone file per directory. | Removing a form measurably simplifies precedence or eliminates an ambiguity. |
| Templates | Keep starter round trips and CommonJS loading. | A supported template loses its documented use case. |

The approved breaking changes for this candidate are limited to those in
the [0.80–0.89 migration notes](src/content/docs/changelog.mdx). No additional
public removal is proposed for 0.90. A v3 project may still be a current
file-only installation from 0.78. Removing its reader would force a migration
without reducing the number of writers. Even a v5 record can lack evidence.
Continue to reject ambiguous ownership before planning.

Before freezing contracts, repeat the packed tests on the minimum Node
version and supported operating systems. Require independent pilots with a
shared resource, a customized upstream update and a recovery rehearsal.
Record file hashes and owners before and after each exercise. A stale
approval, lost local edit or changed ownership blocks release.
