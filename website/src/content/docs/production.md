---
title: Roll out Regpick to a team
description: Adopt an existing component, rehearse a lockfile migration, check a private release in CI and restore a verified checkpoint.
---

Start with one application and a component whose local behavior you can test. This guide uses Regpick 0.78.0 and npm. Run commands in the package that owns the components. In a workspace, run dependency installation where the package manager keeps its lockfile.

## Establish a checkpoint

1. Record the current Git commit and inspect both staged and unstaged changes with `git status --short`. Save local work, including untracked files, in a private checkpoint. Run the application tests and record any existing failures.
2. Keep the corresponding registry revision, project configuration, plugin versions, package manager lockfile, `regpick.lock.json` and any `.regpick/bases` together with the source. Back up ignored local inputs separately. Check that you can build a second checkout before changing the first.
3. Review configuration and plugin code before running even a preview. Both can run JavaScript with your account's permissions. If a journal is pending, [handle the interrupted operation first](/how_to/#recover-after-an-interrupted-write).
4. [Install the exact CLI version](/getting-started/) on a migration branch. Check `npx regpick --version` in the package and in CI. Older clients such as 0.22.0 can write during previews.

| Starting point | First review |
| --- | --- |
| Customized shadcn files | [Verify the installation commit](/preview/#verify-the-original) with the original manifest and aliases. Track each installation group separately. Stop on `unverified`. |
| Existing Regpick lockfile | Run `npx regpick status` and `npx regpick doctor --bases`. Compare the component names, registry identities and originals with the checkpoint. |
| New private registry | [Validate the built items](/registry_format/#try-a-built-registry), review the target paths and choose a pilot item. Keep credentials outside manifests and reports. |

For a shared checkout, review the contents and redistribution rights of originals before choosing `--portable`. Commit the required originals with the lockfile. [Check them in a fresh clone](/preview/#check-merge-bases-in-another-checkout) where the author's private cache is unavailable.

## Rehearse a lockfile migration

Use an empty disposable npm project with the verified CLI installed. Create `tokens.json` containing `{"theme":{"density":"compact"}}`. Save this as `regpick.config.json`.

```json
{"install":{"jsonTargets":["tokens.json"]}}
```

Save this as `catalog.json`. The utility keeps one tracked file through the entire exercise.

```json
{
  "items": [
    {"name":"label","files":[{"path":"label.ts","target":"src/label.ts","content":"export const label = 'Item';\n"}]},
    {"name":"button","files":[],"jsonProperties":[{"path":"tokens.json","pointer":"/theme/radius","value":8}]},
    {"name":"card","files":[],"jsonProperties":[{"path":"tokens.json","pointer":"/theme/radius","value":8}]}
  ]
}
```

To rehearse an upgrade in this disposable project, start with an empty legacy `regpick.lock.json` containing `{"lockfileVersion":3,"components":{}}`. Keep existing project lockfiles intact.

Run one command at a time. Inspect `lockfileVersion` in `regpick.lock.json` and the contents of `tokens.json` after each step. The confirmations below apply only to this fixture.

```bash
npx regpick add ./catalog.json label --portable --yes
npx regpick add ./catalog.json button card --diff
npx regpick add ./catalog.json button card --yes
npx regpick remove button --yes
npx regpick remove card --yes
```

| After | 0.78.0 | Development build | Expected result |
| --- | --- | --- | --- |
| Add label | v3 | v5 | Only the utility is tracked. |
| Preview button and card | v3 | v5 | Both documents remain byte-for-byte unchanged. |
| Add both owners | v5 | v5 | The radius is 8. Both components claim it. |
| Remove button | v5 | v5 | Card still owns the radius. |
| Remove card | v3 | v5 | The managed radius disappears. The original density and utility remain. |

Upgrade all writers and CI jobs together. Resolve pending operations with the original CLI first. [Migrate v1 and v2 lockfiles](/roadmap/#migrate-a-v1-or-v2-lockfile) before switching to the development build. It writes v5 even for projects that only track files. Clients before 0.42.0 cannot read v5. Recreate approvals after switching versions or reformatting the lockfile. [Review the format and resource identities](/roadmap/#review-the-lockfile-diff) after an applied change. Moving a pointer can orphan custom annotations. Save those separately before moving it.

## Review a private release across applications

Keep an immutable copy of the proposed release and its revision. Assign an owner to each application in the [project roster](/preview/#compare-candidate-readiness). For separate repositories, collect version 4 summaries for the same candidate. Keep detailed diffs in the application repositories.

```bash
npx regpick review projects.json --candidate release.json --check --format json
```

Check the roster against the expected applications even on exit 0. For `incomplete`, regenerate missing evidence. For `blocked`, give the application owner the conflict or failed check. Both outcomes exit 2. Exit 1 requires investigating the command or its inputs. For `ready`, [review and approve the specific application plan](/how_to/#review-an-update-in-an-existing-project). Read each row’s `decision` before relying on its `status`. Even `status: "current"` can be blocked if portable originals have yet to reach Git HEAD. A `current` decision still needs application tests.

A file can have a clean merge while the application is blocked. For example, a tracked button with a private original and an incomplete TypeScript check can produce `status: "merge"`, `decision: "blocked"` and blockers `bases` and `types`. [Verify portable originals in Git](/preview/#share-a-review), install the application's compiler and dependencies, then [repeat the candidate check](/preview/#compare-candidate-readiness). Regenerate the summary before rerunning the review.

### Check the candidate in GitHub Actions

Use this job in a trusted review repository with a committed npm lockfile, Regpick in devDependencies and the roster, summaries and candidate in the checkout. The job checks a prepared release. It performs no application updates. Restrict who can change the workflow and inputs. Keep secrets out of untrusted checkouts.

```yaml
name: Review design system candidate
on: workflow_dispatch
permissions:
  contents: read
jobs:
  readiness:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      - run: npm ci --ignore-scripts
      - name: Check every application
        run: |
          ./node_modules/.bin/regpick review projects.json --candidate release.json --check --format json > "$RUNNER_TEMP/readiness.json"
```

The last command passes the CLI exit code to the job. The JSON stays on the runner until cleanup. To inspect individual decisions, rerun the same command locally against the same inputs without redirection. For a single application, use the [project checks and exit codes](/how_to/#choose-a-ci-check).

## Accept or restore the pilot

Inspect the source diff and all shared documents. Test the customized behavior, run the application build and repeat the update check. A merged file can remain locally modified. Expand the rollout only after a second checkout reproduces the result.

If validation fails after a completed write, pause the rollout. For a pending journal, [preserve the backups and inspect the last completed step](/architecture/#recovery-limits) before attempting recovery. A retry can continue into a new write.

For a completed migration, keep the failed checkout intact. Restore a separate copy of the checkpoint from before the migration, including local files, originals and both lockfiles. Restore the matching dependency tree with the project's locked install command. Compare files with the checkpoint, run the baseline tests and verify the tracked ownership again. If the checkpoint predates Regpick, use the original application's tests and source diff. Preserve any later independent edits separately and reapply them after verification. Never force a downgrade by changing only `lockfileVersion`.
