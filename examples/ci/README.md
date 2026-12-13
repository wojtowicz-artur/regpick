# Review a registry update in CI

These examples use the main checkout with the `regpick/review` export.
Install a build containing that export and commit your package manager's
lockfile before using the workflow in another repository. For a quick local
test, run the following in the root of the Regpick checkout on Node 24.

```bash
npm ci
npm run build
node examples/ci/demo.mjs
```

The demo creates six temporary projects, checks one synthetic candidate, runs
the exporter and collector and verifies each outcome. It removes its temporary
projects after the run. The demo exits successfully when the expected blocked
cases are detected.

## Check one consumer

Copy [review.mjs](review.mjs) to `examples/ci/` and
[regpick.yml](regpick.yml) to `.github/workflows/` in a consumer.
The workflow reads tracked registries, checks for updates and writes a Markdown
table to the GitHub job summary. It uses read-only repository permissions and
does not post comments. For local output use the following pipeline in Bash.

```bash
set -o pipefail
./node_modules/.bin/regpick update --merge --check --json |
  node examples/ci/review.mjs --project Store --owner Commerce
```

Review a conflict in the consumer with `regpick update --merge --diff`. Use
the returned plan ID only after reading the changes. A shared review omits
source names, file paths, registry URLs, patch text, package specs, plan IDs
and raw errors. Never share the raw CLI JSON as a summary.

## Check proposed TypeScript in memory

The optional [typecheck.mjs](typecheck.mjs) script checks a fresh
`--diff --json` preview in the consuming project. It can catch undeclared
imports and changes that break existing callers, including after a merge.
The CLI alone checks the registry declarations and planned file operations.

Copy the script to `examples/ci/` in a trusted project with the Regpick preview.
Use the project's TypeScript version (tested with 6.0.3). Declare the script's
dependencies directly so it also works with strict package manager layouts.

```bash
npm install --save-dev ajv@8 diff@9 typescript@6
set -o pipefail
./node_modules/.bin/regpick add @acme/button --diff --json |
  node examples/ci/typecheck.mjs
./node_modules/.bin/regpick update --registry @acme --candidate ./release.json \
  --merge --diff --json | node examples/ci/typecheck.mjs tsconfig.app.json
```

Choose the command for your planned operation and supply your own registry
name. The default configuration is `tsconfig.json`. Use a single application
configuration without project references. All required packages must already
be available. A proposal with a pending package install is incomplete.

| Code | Meaning |
| --- | --- |
| 0 | TypeScript checked the project and the proposed TypeScript files without diagnostics. |
| 1 | The compiler reported diagnostics. Existing errors in the project also count. |
| 2 | The check could not run, for example due to conflicts, missing patches, skipped files, pending packages or no proposed TypeScript writes. |

The script creates no files. It applies patches in memory and checks all
proposed TypeScript sources, including newly created paths outside existing
include globs. CSS files are counted separately. Styling, runtime behavior
and package installation still need testing. Run this in the same project as
the preview, before editing any files. A patch only covers the changed lines
and their context. For a live update keep using `--expect-plan` at apply time.

Keep diagnostics local. They can contain source paths and project details.
Do not add this output or the raw diff to the shared summary. To replay
the checker tests in the Regpick checkout after a build, run
`node scripts/test-preview-types.mjs`.

## Check a release before publication

[review-projects.yml](review-projects.yml) demonstrates a matrix for
`apps/store` and `apps/dashboard` in a monorepo. The root installs Regpick,
each app has its own lockfile and `components.json`, and `release.json` contains
the complete candidate items for `@acme`. Adapt the matrix, the registry
and [projects.json](projects.json) together. The roster defines every expected
project, the team responsible for it and the location of its result.

For separate repositories, run the export step in each repository's own
environment against the same candidate. Use your existing artifact transport
to share only the approved summaries. A local collector can read those files
without access to the consumer repositories.

```bash
set -o pipefail
./node_modules/.bin/regpick update --registry @acme --candidate ./release.json \
  --merge --check --json | node examples/ci/review.mjs --export > store.json
```

A pending update produces a valid artifact and exits 1. Collect artifacts
even when the check fails. Place them in the paths specified by the roster,
relative to the roster's directory. The supplied example expects
`examples/ci/results/store.json` and `examples/ci/results/dashboard.json`.
Compute the expected digest from the exact published bytes.

```bash
candidate_id=$(sha256sum release.json | cut -d ' ' -f 1)
node examples/ci/review.mjs --collect examples/ci/projects.json \
  --candidate-id "$candidate_id"
```

The collector exits 0 only when every expected project reports a current
version of the requested candidate. Missing results, malformed data,
mismatched candidates and untracked projects require review. Package and file
conflicts block a whole update. Writes in the table are proposals, and merges
are a subset of those proposed writes. An error can prevent calculation of
file counts.

Only run project checks in environments suitable for the project's own code.
Regpick can load executable configuration and plugins. Keep secrets out of
untrusted pull requests. Verify that sharing the counts and the candidate hash
is appropriate for your projects. A digest identifies bytes and does not
authenticate the sender.
