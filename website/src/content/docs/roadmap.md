---
title: Road to 1.0
description: How Regpick will evaluate API stability, migration safety and documentation before 1.0.
---

[Regpick 0.78.0](/changelog/) includes a [production rollout guide](/production/) and checks for lockfile migrations and application readiness. Each stage has a concrete check to complete before the next release. Dates and version numbers for intermediate releases are open.

## Review foundations before freezing contracts

Use 0.78.0 as a reference for [compatibility experiments](/architecture/#foundations-review-before-10).
No pre-1.0 release sets a permanent compatibility floor. Decide separately
which saved records, callback protocols and reports to carry forward. Document
any cutoff before release. Older reports can be regenerated. A project with
unrecognized state or an unfinished journal must remain intact.

Before adopting a new writer, verify the first installation, recovery after
each commit step, shared ownership and local edits on all supported platforms.
Keep the old readers until rejection or import can be tested independently
from rollback. Review the API and command surface after those boundaries are
settled.

## Validate guided updates

Exercise [shared value review](/commands_stories/#review-shared-values) in projects with several owners. Verify that local overrides survive removal, that skipping a dependency excludes its consumers and that changing a document during review prevents stale writes. Package conflicts still require compatible requirements.

## Define the public API

The following scope is proposed for 1.x. Regpick is still on 0.x. Experimental interfaces may change before 1.0.

| Surface | Proposed compatibility commitment |
| --- | --- |
| [CLI](/commands_stories/) | Keep documented commands, long options and exit codes. Preserve preview behavior for `--dry-run`, `--diff` and `update --check`. Human-readable labels and help text can change. |
| [JSON results](/commands_stories/#read-json-in-scripts) | Preserve the meaning and types of `schemaVersion`, `command`, `status`, existing command fields, `error.code` and documented error details. Scripts should branch on codes, never on message text. |
| [Configuration](/configuration_reference/) | Preserve the documented meanings and defaults of `registry.sources`, `registry.preferManifestTarget`, `resolve.targets`, `resolve.aliases`, `install.packageManager`, `install.overwritePolicy`, `install.jsonTargets` and `install.allowOutsideProject`. |
| [TypeScript client](/commands_stories/#plan-from-nodejs) | Keep `defineConfig`, `createRegpick`, their documented option types, read methods and result discriminants. Import through package exports. Internal filenames and bundle names can change. |
| Review | Preserve `summarizeUpdate`, `summarizeProject`, `summarizeCandidate`, `evaluateRelease`, `renderMarkdown` and `reviewTable` from `regpick/review`. Version summary formats separately from CLI results. |

**Experimental** features include `openProject`, `regpick/write`, `regpick/plugin`, resource declarations, `install.cssTargets` along with plugin reports and `--explain`. Plan IDs are opaque. Recompute a plan after upgrading, then review it before approving a write.

**Proposed deprecation policy for 1.x** — Announce a replacement in the changelog and mark deprecated TypeScript declarations with `@deprecated`. Keep the old form working through the rest of the major version. Document the migration before removing it in a new major. A breaking change to default JSON results also requires a new schema version. Diagnostics must keep JSON stdout machine-readable.

### Compatibility audit for 0.86

The development package retains four import paths with 25 JavaScript values and 69 type-only exports. The audit checks declarations against 0.59.0 and 0.72.0 with the [plugin migration](/configuration_reference/#migrate-unversioned-plugins) and generic consumer checks documented separately. Matching declarations alone cannot guarantee an unchanged CI decision.

| Import | Values / types | Decision |
| --- | --- | --- |
| `regpick` | 3 / 41 | Keep the client and configuration helpers. Validate JSON sources before merging. Retain parent files, package settings and executable modules because they have distinct loading behavior. |
| `regpick/plugin` | 7 / 9 | Keep the versioned source, transform and resource protocols. The helper version follows the kind of plugin. |
| `regpick/write` | 1 / 4 | Keep writes separate from planning. Recompute plan references after an upgrade. |
| `regpick/review` | 14 / 15 | Keep the exporters and renderers. [Require sufficient evidence](/commands_stories/#choose-a-review-summary) before accepting a release. |

The packed consumer test compares three exports of the same current candidate. Only v3 includes external revisions. The v4 readiness collector remains separate because it can accept changes ready for review.

### Plugin compatibility before 1.0

The development build retires the four unversioned configuration variants.
[Follow the migration guide](/configuration_reference/#migrate-unversioned-plugins)
before loading a project with these hooks. Compatibility tests below exercise
versioned sources, file transforms and resource definitions.

Use the [plugin contracts](/configuration_reference/#plugin-contract-reference)
as the review checklist for changes to `regpick/plugin`. The current 0.x
compatibility target covers documented calls with valid inputs. Check both
TypeScript compilation and the behavior of previously compiled JavaScript.
The order of transforms, the meaning of `null`, inline source loading and
ownership of valid claims are part of that review. Exact diagnostic wording,
callback counts during planning and plan IDs across releases are outside it.

Run `npm run build` and `npm run test:package`. The package suite uses
SHA-256-pinned npm archives and the candidate's installed runtime dependencies.

| Earlier release | Install and upgrade a source, transform and resolver | Run previously compiled tests for all four helpers |
| --- | --- | --- |
| 0.44.0 | Yes | Helpers unavailable |
| 0.59.0 | Yes | Yes |
| 0.72.0 | Yes | Yes |

Each old CLI installs a component. The candidate loads the same emitted plugin
module, validates the catalog, rejects an approval after a resolver version
change and updates a JSON property while keeping an unrelated local field.
A second check must find no pending changes. Removal must leave the local field
intact. These fixtures cover selected releases and inputs. Test third-party
plugins against their own dependency versions as well.

**Proposed change policy for 0.x.** Allow deliberate breaking changes during the foundations review. For an incompatible
callback protocol, introduce a new `apiVersion` and provide an example migration.
During alpha, document the replacement and test that retired configurations
fail with migration guidance. Once a contract is stable, follow the 1.x policy. A safety fix may immediately reject
previously accepted unsafe declarations. Document the rejected input and how
to correct it. Experimental exports have no fixed support period. Apply the
1.x policy above only to contracts explicitly promoted to stable.

### Check public declarations against 0.59.0

Run `npm run build` and `npm run --silent audit:api` to compare a checkout with both 0.59.0 and 0.72.0. The [follow-up audit](/architecture/#architecture-and-api-audit-for-0750) covers four entry points, three JSON schemas and the dependency rules for source directories and root files. The same declaration checks run as part of the installed package tests.

The development audit reports the removal of `TransformContext` and addition of
`PackageManagerPlugin`. It checks the revised plugin union and configuration
types against the retained baseline shapes, including the new manager identity.
The 0.44.0 consumer fixture omits its unused import of the retired context.

### Check a package against 0.44.0

From the repository root, run `npm ci`, `npm run build` and `npm run test:package` with Node.js 24 and `tar`. The package test compiles the same TypeScript consumer against each package independently. It creates a project with 0.44.0, then passes current, pending and invalid update results from the candidate CLI through both schemas and both consumers.

The 0.44.0 schema rejects unknown fields. Default previews omit plugin provenance. For `--explain --json` or the new Tailwind `@theme` selector, use the schema and types from 0.45.0 or later. Code that exhaustively checks CSS selectors needs to handle `@theme` when upgrading.

## Verify upgrades and recovery

The development test suite checks that the v2 file from 0.22.0 is rejected unchanged and that v3 files from 0.34.0 and 0.35.0 upgrade to v5. It covers edited files, a missing registry dependency, same-name components from different registries, an interrupted write and a repeated update. Run `npm test -- src/__tests__/e2e/upgrade.e2e.test.ts` to repeat these scenarios. The release checklist still requires verification on each supported platform.

### Migrate a v1 or v2 lockfile

Check `lockfileVersion` in `regpick.lock.json`. The development build reads v3, v4 and v5. It stops on v1 and v2. [Older recovery journals](/architecture/#unsupported-recovery-journal) require the original CLI even when the lockfile is v3 or later. If the version is newer than v5, use the matching writer. Sending that file through an older CLI could lose data.

1. Pause CI and other writers. Preserve the complete checkout, including local edits, ignored originals and any recovery files. Finish an interrupted operation with the CLI that started it before switching versions. Keep the original journal and backups together.
2. In a separate copy of the recovered project, verify that the JSON has unique keys and the registry points to the expected revision. Install `npm install --save-dev --save-exact regpick@0.78.0` and check `npx regpick --version`. This is the intermediate release for compatible v1 and v2 records.
3. Run `npx regpick update --diff`. Review the registry dependencies and every file action. For example, an old record may gain an empty dependency list while a locally edited file shows `preserve`. If the plan is acceptable, run `npx regpick update --expect-plan <plan-id> --yes` with the ID from that preview. Keep any selection flags identical.
4. Check the resulting version and compare the files, owners and hashes with the checkpoint. A preview or a no-op can leave the old format in place. If there is no suitable change, stay on 0.78.0 until a reviewed operation writes a compatible file. Never change just the version number or delete the lockfile.
5. Once the file is v3, v4 or v5, test the project, save a new checkpoint and [upgrade all clients together](#upgrade-an-existing-project). Recreate approvals with the target CLI.

### Upgrade an existing project

1. Save a clean checkpoint or a complete backup, including local edits, `regpick.lock.json`, any portable bases, package manifests and package manager lockfiles. Pause other writers. If a journal is present, [check the interrupted operation](/how_to/#recover-after-an-interrupted-write) first.
2. [Install the chosen release](/getting-started/) and confirm it with `npm ls regpick --depth=0`. **Never rely on preview flags in 0.22.0.** That release can ignore them and write files.
3. Run `npx regpick doctor --json` and `npx regpick update --merge --check --json` separately. In CI, capture both outputs even on exit 1. Resolve missing dependencies and check file conflicts locally with `npx regpick update --merge --diff`. Use `--registry` when names repeat.
4. Apply the reviewed plan with the same selection and merge options. Check the [expected lockfile format](#review-the-lockfile-diff) for your CLI. Run the project tests and repeat the preview. Commit the lockfile with the project changes.
5. If verification fails, stop writes and preserve the failed copy for diagnosis. Restore the entire checkpoint in a separate directory, including the previous CLI version and matching lockfiles. Reinstall dependencies from the restored package manager lockfile and verify the project before resuming work.

### Review the lockfile diff

Regpick 0.78.0 accepts compatible v1 through v5 files. The development build requires [migration for v1 and v2](#migrate-a-v1-or-v2-lockfile). Previews leave supported files untouched. The first applied change that writes the lockfile upgrades older formats. An unchanged project can keep its existing file.

The development build requires valid UTF-8 and unique JSON keys in lockfiles, journals and lockfile backups. A repeated key can hide an earlier file hash or ownership record. If you see `Duplicate JSON property`, preserve the original bytes before opening the file in a formatter. Compare the raw text with a verified checkpoint. For an interrupted operation, keep the journal and backups together and follow the [recovery guidance](/architecture/#recovery-limits).

| Remaining resources | 0.78.0 | Development build |
| --- | --- | --- |
| Any JSON property, with or without CSS variables | v5 | v5 |
| CSS variables only, alongside any tracked files or packages | v4 | v5 |
| No JSON properties or CSS variables | v3 | v5 |

In the development build, `add`, `update`, `track` and `remove` always write v5. Check the records when removing an owner. The released claim should disappear and other owners should retain their records. Never edit the version number to force an older CLI to accept a newer file.

For a retained component, local extension fields on a CSS variable follow its stylesheet, selector and name. Fields on a JSON property follow its document and JSON pointer. Changing the value or reordering declarations keeps those fields. Renaming a member or moving it to another document creates a different identity. Keep a backup of local annotations before upgrading from a release that may have omitted them. Regpick cannot reconstruct fields that an earlier write already removed.

If the process stops during migration, follow the [recovery guide](/architecture/#recovery-limits). After a full rollback from a journal created by 0.72.0 or later, compare the restored lockfile with your checkpoint byte for byte. Recompute the plan before retrying.

## Test the documentation

Run the [getting started guide](/getting-started/) and [local merge example](/how_to/#try-a-local-update) in clean projects using the packed release. Run the [migration rehearsal](/production/#rehearse-a-lockfile-migration), verify the CI checks against a blocked release and restore a pilot project from its checkpoint.

**Ready when** every documented example runs with the packaged CLI and readers can verify the outcome from the files and output shown in the guide.

## Validate a release candidate

Publish a candidate under the npm `next` tag. Invite users to test it on real projects and report differences between previews and actual changes. Document any remaining limitations.

**Ready for 1.0** when the compatibility checks pass, the release process can publish and install a verified package, and there are no unresolved issues involving data loss or unexpected writes.
