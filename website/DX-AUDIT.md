# Regpick CLI audit for 0.70

The baseline was published 0.69.0 on macOS, Node.js 24.22.3, npm 11.19.1.
This engineering walkthrough uses disposable projects and synthetic registries.
It measures program behavior. Usability with new users and real production
repositories still needs a pilot.

## Findings by workflow

| User | Evidence | Finding and next action |
| --- | --- | --- |
| First-time user | `help start` and the offline demo | The initial guide covered install and update but omitted completion. It now points to shell setup. Observe a new user enabling completion with a project-local install. |
| Existing shadcn user | Website Git tracking walkthrough and the shadcn installation check | Tracking and candidate preview passed on the documented layout. Try nested directories and nonstandard aliases in a pilot. |
| Component maintainer | `npm run test:dx` | Changing an unrelated JSON field invalidated the approved plan. A fresh preview preserved that edit and the local TSX customization. Keep the second review explicit. |
| Registry author | Packed registry starter and validation | A generated registry passed its tests and offline preview. Test a representative private catalog with real dependencies before rollout. |
| Plugin author | Packed source, transform and resource starters | All three starters passed their tests and previews. Evaluate how easily a maintainer can diagnose version drift across consuming apps. |
| CI engineer | Invalid report flags and missing, malformed or outdated summaries | `review --json` gave generic advice. It now suggests `--format json`. Artifact diagnostics identify the roster row on stderr without copying artifact data. |
| Design system team | `node examples/ci/readiness.mjs` | The eight expected projects included one ready, one current, five blocked and one incomplete. The missing job stayed in the report. The initial guide now includes the multi-project command. |

## Repeat the lifecycle check

From a built checkout, run `npm run test:dx`. To exercise another installation,
pass its JS entry as `npm run test:dx -- /path/to/regpick/bin/regpick.js`.
`npm run test:package -- --examples` also runs the scenario against a clean
installation of the locally packed package.

The check creates an isolated project with a local shadcn registry, a JSON
catalog and a declared package requirement. It checks project file bytes before
and after previews, the conflict report and a rejected stale approval. It then
applies a fresh plan, checks a second update, removes both components and
verifies the remaining local edits. It exercises package requirements offline.
It does not install a real dependency or compile an application.

## shadcn interoperability

The published 0.69.0 package and the local 0.70 branch both passed
`node scripts/test-shadcn.mjs /path/to/node_modules/shadcn` with shadcn 4.24.1.
To target an installed Regpick package, pass its package directory as the second
argument. The walkthrough uses the real shadcn CLI with local fixtures, both RSC
settings, Git adoption and a fresh clone. It checks that an edited upstream
registry invalidates approval and that merging preserves the customization.
The two-consumer build example detected a clean merge in Store and a conflict
in Dashboard, along with different revisions of one shared dependency.

## Local measurements

Measured on the release branch before the 0.70 changes. These are reference
measurements for this machine. They are unsuitable as cross-platform thresholds.

- `npm run benchmark:registry -- --local --size 1000 --runs 3` measured median CLI times including startup. List took 117 ms, add preview 206 ms, update check 271 ms, doctor 188 ms and validation 188 ms.
- `npm run benchmark:review` evaluated 10,000 synthetic summaries in a median of 90.25 ms over nine runs after warmup. Evaluation plus full Markdown took 96.54 ms. Both exclude reading files, parsing JSON and running consumer checks.

## Production pilot checklist

1. Select a trusted application checkout and a private registry with permission from their owners. Use a disposable clone and a dedicated cache. Record the commit, Node version, CLI version and candidate digest.
2. Run the application build and tests before the exercise. Capture `doctor --bases`, a merge preview and the conflict report. Keep full logs and source diffs in the consumer repository.
3. Compare the candidate across the entire expected roster. Record missing results separately. Investigate blocked or incomplete rows before proposing an update.
4. For an available registry update, inspect the diff and apply only its matching plan in the clone. Compare changed paths with the preview. Check local edits, shared values, dependency changes and repeated previews.
5. Rerun the application build and tests, then verify recovery in a separate clean copy. Stop on any unexpected write, stale approval accepted or lost edit. Record time to first successful preview, questions requiring assistance and any manual workarounds.

A readiness report cannot authorize writes. Keep candidate review and application approval separate.
