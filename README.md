# regpick

[![npm version](https://img.shields.io/npm/v/regpick.svg)](https://www.npmjs.com/package/regpick)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

A powerful, lightweight CLI tool to browse, select, and install components from any shadcn-compatible registry. Zero configuration required.

## Documentation

Full documentation, guides, and configuration references are available at:  
**👉 [https://regpick.vercel.app/](https://regpick.vercel.app/)**

## Quick Start

```bash
npx regpick init
npx regpick add <registry-url>
```

## Inspect changes

```bash
npx regpick add ./registry.json button --dry-run
npx regpick status
npx regpick doctor
npx regpick update --diff
npx regpick update --check
```

These commands leave project files, dependencies and pending journals untouched.
Use `update --check` in CI to fail when updates are available or a registry cannot
be checked. Run `update` to select changes. Conflicting edits require an explicit
`--overwrite`. See the [command guide](website/src/content/docs/COMMANDS_STORIES.md).

## Development

See the [architecture guide](website/src/content/docs/architecture.md) for the command flow, code layout, and recovery limits.

Use Node.js 24 and npm. Checks on pull requests and pushes to `main` also exercise the CLI on Node.js 20.19 or newer in the 20.x series.

```bash
npm ci
npm test
npm run list -- ./examples/simple-utils-registry/registry.json
```

The test setup runs type checking, linting and the build before the unit and end-to-end tests.
Use `npm run test:integration` to run the end-to-end CLI tests on their own.
Run `npm run schema:generate` after changing the [configuration model](src/domain/configModel.ts).
Tests compare the published JSON schema with the model and validate representative configurations.

The documentation site uses Astro 7 and has a separate lockfile. Use Node.js 24 for this workflow.
Run `npm ci --prefix website` and `npm run docs:dev` from the repository root.
When Astro starts in the background, use `npm --prefix website run dev -- status` to check the server
and `npm --prefix website run dev -- stop` to stop it.
Use `npm run docs:build` to build the static site and check local links and section anchors.
