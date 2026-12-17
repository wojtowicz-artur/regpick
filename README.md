[![AKARI Works — Regpick](https://raw.githubusercontent.com/akariworks-dev/regpick/main/assets/regpick-banner.svg)](https://akariworks.dev/regpick/)

Regpick installs source files from shadcn-compatible registries into your project.
Customize a component, preview the next upstream update and choose which edits to keep.

[Documentation](https://akariworks.dev/regpick/) · [Playground](https://akariworks.dev/regpick/playground/) · [AI & Agents](https://akariworks.dev/ai/#regpick-update)

**Unreleased alpha changes.** This checkout requires v5 lockfiles with explicit component names, `regpick.config.*` standalone files and direct plugin exports. Review the [migration notes](website/src/content/docs/changelog.mdx#unreleased) for the updated readiness API and shadcn import rules.

## Installation

Use Node.js 22.13.0 or newer. From a project with a `package.json`, install
[Regpick from npm](https://www.npmjs.com/package/regpick) as a development dependency.

```bash
npm install --save-dev --save-exact regpick@latest
npx regpick --version
```

**The development build requires lockfile v5.** It also checks lockfile
backups in recovery journals. For other formats, preserve the project and
use a matching CLI. Finish pending writes with the CLI that started them.
Never change the version number by hand or delete the lockfile.

## Quick start

Try a complete update without changing your project or connecting to a registry.

```bash
npx regpick demo
```

The demo edits a greeting in a temporary project. It merges a punctuation change,
shows a conflict when both sides edit the same name and checks that removing
the component preserves your work. It then deletes the temporary project.

### Install a component

Download `demo.json` from the [sample registry walkthrough](https://akariworks.dev/regpick/getting-started/#want-the-button-from-the-demo)
and save it next to `package.json`. List the available components and preview
the files and dependencies that the button would add.

```bash
npx regpick list ./demo.json
npx regpick preview add ./demo.json button --diff
```

If the preview looks right, install the button and save its original source
for future merges.

```bash
npx regpick add ./demo.json button --save-base
```

Commit `regpick.lock.json` with the component. The original source stays in
your local cache. For a shared project, see [sharing merge bases](https://github.com/akariworks-dev/regpick/blob/main/website/CLI.md#share-merge-bases-with-a-team).

### Review an update

In `src/components/ui/button.tsx`, change `px-3` to `px-5`. Follow the
[update walkthrough](https://akariworks.dev/regpick/getting-started/#review-updates)
to replace `demo.json` with the height update. Preview the merge without writing files.

```bash
npx regpick update button --merge --diff
```

The diff should show `minHeight` changing from 40 to 44 while keeping `px-5`.
Try the padding update from the same walkthrough to see a conflict. Run
`npx regpick update` in a terminal to choose which value to keep.

## More workflows

- **Existing components.** Run `npx regpick track` to verify the original source
  of a [customized shadcn component](https://akariworks.dev/regpick/preview/#track-interactively).
- **Registry authors.** Run `npx regpick create` to start a
  [registry or plugin](https://akariworks.dev/regpick/commands_stories/#create-a-registry-or-plugin).
- **CI.** Use `npx regpick update --check --json` to distinguish available
  updates from errors. Check the reported scope. An empty project can pass
  without checking any components.
- **Multiple applications.** Compare [candidate readiness across projects](https://github.com/akariworks-dev/regpick/blob/main/website/CLI.md#compare-candidate-readiness-across-applications)
  before rolling out a registry update.

## Roll out a private release

[Rehearse a lockfile migration](https://akariworks.dev/regpick/production/#rehearse-a-lockfile-migration)
before adding shared values to an existing application. Check the retained owners
and verify portable originals in a fresh checkout.

For a prepared candidate and a [project roster](https://akariworks.dev/regpick/preview/#compare-candidate-readiness), run

```bash
npx regpick review projects.json --candidate release.json --check --format json
```

Check each application's `decision`. Even a `current` upstream status can be
blocked by missing originals in Git. Exit 2 means a blocked or incomplete
review. Exit 1 indicates an error. On exit 0, review the proposed changes
and run the application tests before applying an update.

## Documentation

[Getting started](https://akariworks.dev/regpick/getting-started/) · [CLI and API guide](https://github.com/akariworks-dev/regpick/blob/main/website/CLI.md) · [Changelog](https://akariworks.dev/regpick/changelog/)

## Development

[Build, test and release Regpick](https://github.com/akariworks-dev/regpick/blob/main/website/DEVELOPMENT.md) · [Report an issue](https://github.com/akariworks-dev/regpick/issues)

## License

[MIT](https://opensource.org/licenses/MIT)
