---
title: Road to 1.0
description: How Regpick will evaluate API stability, migration safety and documentation before 1.0.
---

[Regpick 0.44.0](/changelog/) checks files, CSS variables, JSON properties and packages together in [resource contract tests](/architecture/#resource-contract-tests). Each stage has a concrete check to complete before the next release. Dates and version numbers for intermediate releases are open.

## Define the public API

Document which [CLI options](/commands_stories/), exit codes, JSON fields, configuration keys and Node.js exports will remain compatible throughout 1.x. Mark experimental features explicitly. Define a deprecation policy and explain how breaking changes will be announced.

**Ready when** a project using the documented TypeScript API still compiles against the candidate package and existing scripts can read its JSON output. Include error results in the compatibility tests.

## Verify upgrades and recovery

Keep sample projects from 0.22.0, 0.34.0 and 0.35.0 with local edits, missing registry dependencies and repeated component names. Test preview, update, conflict handling and recovery after an interrupted write on each supported platform.

**Ready when** the upgrade tests preserve user edits, previews leave project files untouched and running an update twice produces no further changes. Record the supported Node.js and package manager versions alongside the results.

## Test the documentation

Run the [getting started guide](/getting-started/) and [local merge example](/how_to/#try-a-local-update) in clean projects using the packed release. Publish a migration guide that covers lockfile upgrades, CI checks and how to restore a project from a backup.

**Ready when** every documented example runs with the packaged CLI and readers can verify the outcome from the files and output shown in the guide.

## Validate a release candidate

Publish a candidate under the npm `next` tag. Invite users to test it on real projects and report differences between previews and actual changes. Document any remaining limitations.

**Ready for 1.0** when the compatibility checks pass, the release process can publish and install a verified package, and there are no unresolved issues involving data loss or unexpected writes.
