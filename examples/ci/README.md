# Review a registry update in CI

Use Regpick 0.38.0 or later with these scripts. Pin the same version
in every project and the collector. Commit the package manager's lockfile.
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

## Compare candidate readiness

With Regpick 0.49.0 or later, test the same inline candidate in each trusted consumer.
Use one checkout for both calls. The compiler option runs the installed
TypeScript. Choose a single application config without project references.
The preview can use a project-relative config path instead of `true`.

```js
import { createRegpick } from "regpick";
import { summarizeReadiness } from "regpick/review";

const client = createRegpick({ offline: true });
const preview = await client.planUpdate({
  registry: "@acme",
  candidate: "./release.json",
  merge: true,
  explain: true,
  typecheck: true,
});
const doctor = await client.doctor({ bases: true });
const summary = summarizeReadiness(preview, doctor);
process.stdout.write(JSON.stringify(summary));
```

With the CLI, use `update --registry @acme --candidate ./release.json --merge
--explain --typecheck --json` and `doctor --bases --json`. Pass both parsed
results to the same exporter even when the CLI exits 1. Send only the v4
summary to the collector. The comparison hashes can reveal equality across
projects. Keep them within your organization.

At the collector, load each summary from its own trusted job. Supply the
complete roster and the SHA-256 of the original candidate bytes from the
release producer. A missing job must keep its place in the roster. A map
lookup can return `undefined` for that project.

```js
import { reviewReadiness } from "regpick/review";

export function checkConsumers(artifacts, expectedCandidate) {
  const result = reviewReadiness([
    { project: "Store", owner: "Commerce", summary: artifacts.get("Store") },
    { project: "Docs", owner: "Design", summary: artifacts.get("Docs") },
  ], expectedCandidate);
  console.log(result.markdown);
  if (!result.ok) process.exitCode = 1;
  return result.rows;
}
```

| Decision | Interpretation |
| --- | --- |
| `current` | No update is pending. The compiler reported `no_changes` and did not run. |
| `ready` | Review a proposed update or merge that passed the checks. |
| `blocked` | At least one check found a blocker, such as a conflict, TypeScript errors, local-only bases or inconsistent shared revisions. |
| `incomplete` | Evidence is missing or incompatible, or the candidate differs. Check `blockers` for the required follow-up. |

A nonempty roster passes only when every row is current or ready. Both
decisions require a successful doctor check, portable bases verified against
HEAD and complete plugin evidence. The report compares shared plugin versions
and external items inside each roster `profile`. Set different profiles only
for intentionally separate configurations. The optional third argument
`{ approval }` applies the same external revision baseline as `evaluateRelease`.
A v4 summary binds the evidence in a single document. It cannot authenticate
its producer. Trust only your own exporters.

The existing `reviewTable` gate still requires every application to be
current. Keep using summaries v1–v3 there. A ready decision in the new report
still requires human review, application tests and the normal write approval.

Run `node examples/ci/readiness.mjs` in a built checkout for seven temporary
projects and one missing job. The demo asserts the expected blockers and
deletes the temporary projects.

### Limit the CI table

Use Regpick 0.50.0 or later with `evaluateReadiness` and the matching
`review.mjs` example. The exporter still produces a version 4 summary.
Provide the SHA-256 of the original candidate bytes from the trusted producer
as `CANDIDATE_ID` in both jobs. Keep the two raw results in the consumer.

```bash
node examples/ci/review.mjs --readiness --candidate-id "$CANDIDATE_ID" \
  --doctor doctor.json --export < update.json > store.json
```

Upload only `store.json` internally, including when the check exits 1.
At the collector, use a trusted [roster](projects.json) with distinct artifact
paths relative to the roster file and an optional `profile` per application.
Keep each project's artifact separate. Missing or malformed files retain
their row. The collector reads at most 32 files at a time.

```bash
node examples/ci/review.mjs --readiness --candidate-id "$CANDIDATE_ID" \
  --collect examples/ci/projects.json --max-rows 20 >> "$GITHUB_STEP_SUMMARY"
```

Use `--json` instead of `--max-rows 20` to write the full evaluation to a
private artifact. Both formats exit 1 if any application is blocked or
incomplete. The existing command without `--readiness` still checks that
applications are already current.

To produce both outputs from the same evaluation in a trusted collector:

```js
import { evaluateReadiness, renderReadinessMarkdown } from "regpick/review";

export function checkReadiness(roster, expectedCandidate) {
  const evaluation = evaluateReadiness(roster, expectedCandidate);
  console.log(renderReadinessMarkdown(evaluation, { maxRows: 20 }));
  if (!evaluation.ok) process.exitCode = 1;
  return JSON.stringify(evaluation);
}
```

The optional positive integer `maxRows` limits the displayed projects.
When truncated, blocked and incomplete applications come first, in roster
order. Totals and decisions cover every application. Use the complete
`ReadinessEvaluation` for automation. Each `ReadinessRow` exposes a
`ReadinessDecision` and `ReadinessBlocker` codes. Keep using `reviewReadiness`
for the complete Markdown and evaluation in one call.

## Check merge bases in a clone

With Regpick 0.48.0 or later, run this after
checking out a commit in a clean consumer. Use this extra gate for projects
that share all tracked originals in Git. Private storage is a valid choice
for other projects and leaves the normal doctor exit code unchanged.

```bash
node --input-type=module <<'JS'
import { createRegpick } from "regpick";
const result = await createRegpick({ offline: true }).doctor({ bases: true });
if (result.status !== "ok" || result.mergeBases?.ready !== true) {
  console.error("Check project health and portable originals with regpick doctor --bases.");
  process.exitCode = 1;
}
JS
```

Only `doctor({ bases: true })` requests the extra Git check. Run
`planTracking({ registry: "ui", components: ["button"], bases: true })`
for local details in `components[].existingBases.files`. Keep raw results
in the consumer. They can identify local paths, private sources and commits.

## Check proposed TypeScript in memory

### Built-in preview in Regpick 0.47.0 and later

Check that `regpick update --help` lists `--typecheck`. Run only in trusted
projects. This option loads the project's installed TypeScript compiler as
executable code. It reads the configured project and overlays the proposed
TypeScript writes in memory, including merged code and newly created files.
It does not need a diff, install dependencies, emit files or run build scripts.

```bash
regpick add @acme/button --typecheck --json
regpick update --registry @acme --candidate ./release.json --merge \
  --typecheck --tsconfig tsconfig.app.json --json
```

Use `typecheck: true` for `tsconfig.json` or `typecheck: "tsconfig.app.json"`
in `createRegpick().plan()`, `createRegpick().planUpdate()` or
`openProject().previewCandidate()`. Choose a project-relative config.
Read the normal result status first, then inspect `result.typecheck.status`.
Use the JSON schema shipped with the same build. Omitting the option keeps
the previous output shape.

| Status | Meaning |
| --- | --- |
| `passed` | No diagnostics in the proposed project. CSS is ignored. |
| `failed` | TypeScript reported diagnostics, including any pre-existing errors. |
| `incomplete` | The check could not cover the plan. Read `reason` and resolve the blocker. |
| `no_changes` | Tracked components are current. No compilation ran. |

Both `failed` and `incomplete` exit 1 and withhold the update plan ID.
`--check` also exits 1 for pending updates even when types pass.
`regpick/review` treats failed checks as `failed` and incomplete checks as
`not_checked`. A successful check leaves any plan ID unchanged. The ID
does not attest to compiler results. Repeat the check after changing
project files or dependencies and keep your usual build and tests.

Use one config without project references. Conflicts, skipped files, pending
package installs, JSON edits, non-TypeScript writes other than CSS, or a plan
without TypeScript writes can make the check incomplete. `checkedFiles` counts
proposed TypeScript writes. `diagnosticCount` covers the entire program. At
most 20 codes and available project-relative locations appear in `diagnostics`.
Keep the raw preview local, especially when using `--diff` or `--explain`.

### Standalone script for earlier releases

The optional [typecheck.mjs](typecheck.mjs) script checks a fresh
`--diff --json` preview in the consuming project. It can catch undeclared
imports and changes that break existing callers, including after a merge.
Regpick 0.46.0 checks local imports before writing and can use this script for compiler diagnostics.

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

Start in the registry project. Use a fresh output file for each CI run and
stop on the first failure. The build checks and `pack` support shipped in 0.37.0.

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

## Compare external revisions

In the same example, Store and Dashboard both pass `doctor` and need no
update from their own registries. Store's mirror serves a 16px icon and
Dashboard's serves a 24px icon. The shared review flags one difference
across two current projects. To investigate it, run the preview in each app.

```bash
npx regpick update --registry @acme --candidate ./release.json --merge --check
```

Find the item code in the local output. Use `--json` for full values under
`externalDependencies`. Compare the registry configuration, cached responses
and published source. Rerun against the same candidate after aligning the
inputs. If projects deliberately follow different channels, review them in
separate groups.

- The candidate ID covers the input file. Each external item ID covers that
  candidate ID and a qualified name. Only items resolved in at least two
  projects for the same candidate are compared. Different subsets are fine.
- Revisions cover the item's type and version, file paths, targets, types
  and contents, package declarations and qualified registry dependencies.
  The check includes transitive items. A revision can change even if the
  publisher reuses a version or omits it.
- Titles, descriptions, mirror URLs, list order, consumer aliases, RSC
  transformations and local edits do not affect the revision. The check
  uses the items fetched for the preview, including any cached responses.
  It cannot establish that a cached response is the latest release.
- When `--exclude @shared/icon` keeps an installed dependency, Regpick
  records the reached item as `retained` and skips that branch. The shared
  review requires a new check without that exclusion. A preview in one
  project keeps the usual CLI exit codes.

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
Compute the expected digest from the candidate file sent to each project.

```bash
candidate_id=$(sha256sum release.json | cut -d ' ' -f 1)
node examples/ci/review.mjs --collect examples/ci/projects.json \
  --candidate-id "$candidate_id"
```

With `--candidate-id`, the collector requires version 3 summaries. It exits 0
when every expected project is current for the requested candidate, passes
doctor and agrees on every shared external revision, with no retained items.
The raw doctor result stays in the runner's temporary directory.
Missing results, malformed data,
mismatched candidates and untracked projects require review. Package and file
conflicts block a whole update. Writes in the table are proposals, and merges
are a subset of those proposed writes. An error can prevent calculation of
file counts.

### Use the review API

Use both CLI JSON objects from the same project. Export one summary per
consumer. Keep every expected project in the collector's roster even when
its summary is missing.

```js
import { reviewTable, summarizeCandidate } from "regpick/review"

// In the consumer
const summary = summarizeCandidate(updateResult, doctorResult)

// In the collector, rows contain { project, owner, summary }
const report = reviewTable(rows, expectedCandidate, { requireExternalRevisions: true })
console.log(report.markdown)
process.exitCode = report.ok ? 0 : 1
```

`current` counts upstream results and `passedDoctor` counts successful
local checks. `report.external.shared` and `report.external.different`
count distinct items. `report.external.retained` counts exclusions per
project. The table shows up to three affected items per row.
`report.differentExternalIds` lists all differing IDs in full.

Update exporters and collectors together. Regenerate every report from the
same project checkout and candidate. The development collector requires
version 3 when a candidate ID is supplied or inferred. Keep the expected
digest in trusted CI configuration. Use `requireExternalRevisions: true` to
require version 3 even when no project reports an ID.

For a live registry, use `summarizeProject(updateResult, doctorResult)`
(version 2) with `reviewTable(rows)`. Every project must pass doctor.
`summarizeUpdate(updateResult)` emits version 1 for upstream counts only.
Setting either policy flag to false cannot waive the required evidence.

Each version 3 summary shares only the ID and revision for each external
item, with `null` for a retained revision. The hashes allow matching items
within a candidate. Someone who knows the candidate ID can guess common
names and check their hashes. Limit access to the intended reviewers.

Only run project checks in environments suitable for the project's own code.
Regpick can load executable configuration and plugins. Keep secrets out of
untrusted pull requests. Verify that sharing the counts and the candidate hash
is appropriate for your projects. A digest identifies bytes and does not
authenticate the sender.

## Compare plugin versions

Regpick 0.45.0 adds optional provenance to update previews, including
components that are already current. Run the following in each application
with Regpick 0.45.0 or later.

```js
import { openProject } from "regpick";
import { reviewProvenance, summarizeProvenance } from "regpick/review";

const plan = await openProject({ cwd: process.cwd() }).plan({ kind: "update" }, { explain: true });
if (!("view" in plan)) throw new Error("Review the update locally");
const origins = reviewProvenance(plan.view);
const artifact = summarizeProvenance(plan.view);
if (!origins || !artifact) throw new Error("Missing provenance");
console.log(JSON.stringify(artifact));
```

Keep `origins` local. It lists registry sources, adapter names, incoming component
versions and the versioned plugins used during planning. Each transform records
whether it changed its input. Resource plugins identify their output targets
without copying values. The report describes this resolution, including
unchanged components. It cannot reconstruct a plugin removed since installation.

Collect only the redacted artifacts in the same project order as your roster.
Pass `undefined` for each missing job.

```js
import { comparePluginVersions, pluginId } from "regpick/review";

const result = comparePluginVersions([webArtifact, adminArtifact]);
if (result.differentPluginIds.includes(pluginId("acme:radius")))
  console.error("Check the radius definition in both projects");
if (!result.ok) throw new Error(JSON.stringify(result));
```

The comparator matches shared names by SHA-256 and compares plugin type, API
version and declared version. Missing or invalid artifacts appear in
`incomplete` by zero-based index. Different plugin sets are allowed. Hashes
can be guessed for common names. Share them only with trusted reviewers.
Run this check alongside the existing candidate and doctor checks.
