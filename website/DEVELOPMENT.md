# Developing Regpick

Run these commands from the repository root unless a step specifies another directory.

[Project overview](../README.md) · [CLI and API guide](CLI.md)

See the [architecture guide](src/content/docs/architecture.md) for the command flow, code layout, and recovery limits.

Read the [0.90 foundations review](FOUNDATIONS-0.90.md) for the current
compatibility recommendations. Run `npm run --silent audit:exports` to
identify internal exports for manual review. See the [sequential release
instructions](../.github/release/README.md#sequential-minor-releases) before
merging a stack of release PRs.

Read the [0.79 foundations audit](FOUNDATIONS.md) for the module decisions,
lockfile experiments and extension boundaries. Run
`npm run --silent audit:foundations` to print the current source inventory as
JSON. The command operates offline and needs no previous build.

Use Node.js 24 and npm. Checks on pull requests and pushes to `main` also exercise the CLI on Node.js 22.

```bash
npm ci
npm test
npm run list -- ./examples/simple-utils-registry/registry.json
```

After building from source, run `node bin/regpick.js update --explain --cwd /path/to/project`
to see which components are current or pending, which plugins ran and which
targets they handled. This is a preview, even with `--yes`. Add `--diff` to see
patches. Use `update --explain --json` to include local plugin metadata in
JSON. Default previews keep the previous result shape.
The [two-project example](../examples/pilot/plugin-review.mjs) demonstrates
how plugin versions affect approvals. Both features are experimental in 0.45.0.

For a local count of repeated HTTP reads, run one command from the checkout
with the optional diagnostics script.

```bash
node --import ./scripts/count-http.mjs bin/regpick.js update --check --json --cwd /path/to/project
```

The script writes three counts to stderr when the process exits. `requests` counts
GETs through Node's Undici client, including redirects and plugin requests.
`unique` counts distinct targets including query strings. `overlapping` counts
requests started while another GET for the same target was still pending.
The script keeps target hashes in memory and prints only counts. Ordinary CLI
results and errors can still contain private details. Matching targets alone
do not establish that responses can be shared.

After installing the website dependencies, run `npm run test:guides` from the repository root to build the manual and exercise its examples against the documented npm release. Pass `-- --archive /absolute/path/to/regpick-VERSION.tgz` to check a local candidate.

After building, use `npm run test:dx` for an offline lifecycle check across two registries. See the [CLI audit and production pilot checklist](DX-AUDIT.md) for the scenarios, measurements and limits.

The test setup runs type checking, linting and the build before the unit and end-to-end tests.
Use `npm run test:integration` to run the end-to-end CLI tests on their own.
After `npm run build`, use `npm run test:package` to pack the CLI, install it in
a temporary consumer project, check its public types and run it with npm.
For each JavaScript entry point, the test compares runtime exports against the
values declared by TypeScript. Missing and unexpected names both fail the test.
Compatibility checks fetch 0.44.0, 0.59.0 and 0.72.0 from npm with `--prefer-offline`,
verify pinned SHA-256 digests and unpack with `tar` in temporary directories.
The declaration audit compares both 0.59.0 and 0.72.0 with the candidate using the
[generic consumer](../scripts/consumer-0.59.mts). The 0.44.0 check compiles [one consumer](../scripts/consumer-0.44.mts)
against each package separately and checks current, pending and error results
against both JSON schemas. See the [compatibility and migration notes](src/content/docs/roadmap.md).
Use `npm run test:package -- npm pnpm yarn bun` with those tools on your PATH
to exercise automatic detection and installation of local fixture packages.
Add `--examples` to install both [example registries](../examples/README.md) and
the [website demo](src/data/demo.json) in separate temporary npm
projects and compile their source with strict TypeScript.
This additional check downloads the examples' dependencies with lifecycle
scripts disabled.
CI tests the packed CLI on Linux, Windows and macOS, including a separate
Linux check on the minimum supported runtime, Node.js 22.13.0.
The release command also runs `npm run test:package` with npm after setting
the new version and before publishing. A failed installation, type check
or CLI test stops the release.

## Verify a release

After publication a separate read-only job checks out the released commit,
waits for the public npm dist-tag and runs `npm run test:package -- --published`.
This mode installs `regpick@latest` into a fresh consumer with a new npm cache
and lifecycle scripts disabled. It compares the installed package version
with the checkout before executing any Regpick commands. A mismatch fails
the job. It cannot undo a publication.

## Test a local archive

To share a test build, run `npm run pack:preview` on a clean commit. The
script rebuilds the CLI and writes a private, versioned tarball and a SHA-256
checksum under `dist-preview/`. Supply a different output directory with
`npm run pack:preview -- ./artifacts`. It leaves the checkout version and Git
tags unchanged. Check the actual archive with
`npm run test:package -- --archive ./dist-preview/regpick-VERSION.tgz`,
using the generated filename.

To run the website walkthroughs with the same private archive, build the
website and pass an absolute path to the archive. This tests the getting
started demo, the local merge in `HOW_TO.md` and Git tracking in temporary
projects.

```bash
npm run docs:build
npm run test:demo --prefix website -- --archive /absolute/path/to/regpick-VERSION.tgz
```

## Publish to npm

The release workflow on `main` uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).
In the npm settings for `regpick`, authorize the GitHub Actions publisher
`akariworks-dev/regpick`, workflow `release.yml`, with no environment.
Select **Allow npm publish** for direct releases. Publishing sets the `latest`
tag without a separate `npm dist-tag` command, so leave **Allow npm dist-tag**
unchecked.

The npm CLI exchanges the runner identity when it publishes. An expired
`NPM_TOKEN` is ignored in this mode. To use a working token instead, set
the Actions repository variable `NPM_AUTH_MODE` to `token` and configure
the `NPM_TOKEN` secret. Use the Release workflow's dry run to check the
release plan without publishing. It cannot verify the npm trust relationship.

## Schemas and documentation

Run `npm run schema:generate` after changing the [configuration](../src/domain/configModel.ts),
[registry](../src/domain/registryModel.ts) or [result](../src/domain/models/results.ts)
models. Tests check the published schemas against the models, examples, packed
manifests and actual CLI responses.

The documentation site uses Astro 7 and has a separate lockfile. Use Node.js 24 for this workflow.
Run `npm ci --prefix website` and `npm run docs:dev` from the repository root.
When Astro starts in the background, use `npm --prefix website run dev -- status` to check the server
and `npm --prefix website run dev -- stop` to stop it.
Use `npm run docs:build` to build the static site and check local links and section anchors.
