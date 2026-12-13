# Review a registry update in CI

Use Regpick 0.36.0 or later for the combined update and project checks.
Commit the package manager's lockfile before copying these workflows.
To try the demo in a Regpick checkout on Node 24, run the following.

```bash
npm ci
npm run build
node examples/ci/demo.mjs
```

The demo creates eleven temporary projects, checks one synthetic candidate, runs
the exporter and collector and verifies each outcome. It removes its temporary
projects after the run. The demo exits successfully when the expected blocked
cases are detected. A current registry with a missing file, a missing package,
an incompatible React declaration or a missing portable base must fail.
An empty installation also fails. The healthy project passes.

## Check one consumer

Copy [review.mjs](review.mjs) to `examples/ci/` and
[regpick.yml](regpick.yml) to `.github/workflows/` in a consumer.
The workflow checks local files and declarations with `doctor`, checks for
upstream updates and writes a Markdown table to the GitHub job summary.
Both checks run even when the first reports an issue. It uses read-only repository permissions and
does not post comments. For local output use the following pipeline in Bash.

```bash
(
  set -o pipefail
  doctor=$(mktemp) || exit 1
  trap 'rm -f "$doctor"' EXIT
  status=0
  ./node_modules/.bin/regpick doctor --json > "$doctor" || status=$?
  ./node_modules/.bin/regpick update --merge --check --json |
    node examples/ci/review.mjs --doctor "$doctor" --project Store --owner Commerce || status=$?
  exit "$status"
)
```

**Upstream** shows whether the selected components need an update. Counts
include dependencies in the plan. Each shadcn namespace counts as a registry.
**Doctor** checks the whole local project, including portable originals and
`package.json` declarations. Local customizations alone are fine. Doctor
warnings are shown separately and do not fail a check. Installed package
versions, TypeScript compilation and runtime behavior need separate tests.

Review a conflict in the consumer with `regpick update --merge --diff`. Use
the returned plan ID only after reading the changes. A shared review omits
source names, file paths, registry URLs, patch text, package specs, plan IDs
and raw errors. Never share the raw CLI JSON as a summary.

## Check proposed TypeScript in memory

The optional [typecheck.mjs](typecheck.mjs) script checks a fresh
`--diff --json` preview in the consuming project. It can catch undeclared
imports and changes that break existing callers, including after a merge.
The CLI alone checks the registry declarations and planned file operations.

Copy the script to `examples/ci/` in a trusted project with Regpick 0.35.0 or later.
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

## Build one candidate for two projects

With Regpick 0.37.0 or later, start in the registry project. Use a fresh
output file for each CI run and stop on the first failure.

```bash
set -e
npx shadcn@4.24.1 build --output public/r
npx regpick validate public/r --format shadcn --registry @acme --json
npx regpick pack public/r release.json --format shadcn --registry @acme
```

Compare `build.candidateId` with the SHA-256 of `release.json` and the
`candidateId` returned by each consumer. Ship the exact bytes through your
artifact store. The catalog contains source code. Keep access consistent with
the registry. Never attach it to the shared review table.

To replay [shadcn-build.mjs](shadcn-build.mjs) in a built Regpick checkout,
install shadcn separately.

```bash
tools=$(mktemp -d)
npm install --prefix "$tools" --no-audit --no-fund --ignore-scripts shadcn@4.24.1
node examples/ci/shadcn-build.mjs "$tools/node_modules/shadcn"
```

The example builds a real shadcn registry in a temporary directory. The first
proposal omits a dependency of `dialog`. The build succeeds, but installing
`dialog` or `command` would leave a missing import. Regpick refuses to pack
it. After the fix, Store can merge a size change while keeping its own color.
Dashboard needs a conflict resolved when its separate `@shared/icon` registry
changes. Both reviews use the same `release.json`. Its digest covers only the
packed namespace. Consumer checks still need the other registries.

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
(
  set -o pipefail
  doctor=$(mktemp) || exit 1
  trap 'rm -f "$doctor"' EXIT
  status=0
  ./node_modules/.bin/regpick doctor --json > "$doctor" || status=$?
  ./node_modules/.bin/regpick update --registry @acme --candidate ./release.json \
    --merge --check --json |
    node examples/ci/review.mjs --doctor "$doctor" --export > store.json || status=$?
  exit "$status"
)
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
version of the requested candidate and a successful doctor check. The raw
doctor result stays in the runner's temporary directory. Missing results, malformed data,
mismatched candidates and untracked projects require review. Package and file
conflicts block a whole update. Writes in the table are proposals, and merges
are a subset of those proposed writes. An error can prevent calculation of
file counts.

### Use the review API

Pass the two CLI v1 objects from the same project to
`summarizeProject(updateResult, doctorResult)` from `regpick/review`. This
produces a version 2 artifact. Pass all expected rows to
`reviewTable(rows, expectedCandidate, { requireDoctor: true })`. Set
`expectedCandidate` to `undefined` for a live registry. Check `report.ok` for
the combined decision. The `current` count refers to upstream results and
`passedDoctor` counts projects with a successful local check.

`summarizeUpdate(updateResult)` still emits version 1 for upstream-only clients.
Update exporters and collectors together. The example collector rejects
artifacts without a doctor result, including version 1 summaries.

Only run project checks in environments suitable for the project's own code.
Regpick can load executable configuration and plugins. Keep secrets out of
untrusted pull requests. Verify that sharing the counts and the candidate hash
is appropriate for your projects. A digest identifies bytes and does not
authenticate the sender.
