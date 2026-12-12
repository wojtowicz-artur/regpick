---
title: Command Stories
---

## Initialize a project

Run `npx regpick init` to create a configuration with defaults in the project directory.
Regpick chooses the file format based on your project. See the [configuration reference](/configuration_reference/)
to customize output paths, registry aliases, and installation behavior.

When the file already exists, you can confirm replacement interactively.
Use `--yes` to keep it without prompting or `--force` to reset it to defaults.
Initialization only changes the config in the requested directory.

## Browse a registry

Run `npx regpick list ui` with `ui` defined in `registry.sources`.
The CLI resolves the alias and lists the number of items, each item's name, and its type.
You can pass a URL or local path directly. If you omit the argument, the CLI uses the
first configured source or asks for one.

If loading the source fails, check the URL, the working directory, and the registry path.
For a local directory, make sure it contains `registry.json`.

## Install components

Run `npx regpick add ui` and select components. The CLI resolves registry dependencies,
plans output paths, and checks for existing files. When `install.overwritePolicy` is
`"prompt"`, you can overwrite or skip conflicts individually or apply a decision to
all remaining conflicts.

After confirmation, the CLI reads the files, rewrites import aliases, and runs transform
plugins. It records the pending operation in `.regpick-journal.json`, writes the files,
updates `regpick.lock.json`, and installs dependencies if you approved them.
If dependency installation fails after the files and lockfile are saved, the next write
command keeps both and warns you to check the dependencies with your package manager.

If writing the files was interrupted, the next write command attempts to remove newly
created files. Regpick checks their hashes first and stops if you have edited them.
Recovery also stops for directories, links outside the project, and unreadable state
files. The journal remains available so you can inspect it, back up your edits,
correct the problem, and retry. Regpick also restores overwritten project files from temporary
backups when their contents still match the interrupted write. Keep work in version
control in case the operating system clears those backups before recovery.

For unattended installs, specify both a selection and `--yes`.

```bash
npx regpick add ui --select=button,card --yes
```

This approves dependency installation and overwrites files under the default policy.
Set `install.overwritePolicy` to `"skip"` to preserve existing files.
A missing registry dependency stops installation before any writes.

Regpick skips unversioned package requests already declared in the project's
`dependencies`, `devDependencies` or `optionalDependencies`. Versioned requests
are skipped when the declared version string matches exactly. A different
version or range is sent to the package manager after approval.

## Check for updates

Run `npx regpick update` to group installed components by their original registry.
For each file Regpick compares the last installed hash, local content, and transformed
registry content. Local edits and deletions survive updates to other files. Paths skipped
during the original installation stay excluded. Use `add --overwrite` to opt back in.
When a registry drops a path, Regpick stops tracking it and leaves the file on disk.

Use `--all` to select every update. `--yes` also approves installation of newly
declared packages. Both flags stop on conflicting local edits or a new target that
already exists. Review those files before using `update --overwrite` to replace them.
An unavailable registry or a missing component stops the update before any writes.

Regpick reads compatible v1 and v2 lockfiles. The next successful change saves v3,
which identifies components by registry source and name. Two registries can supply
a component with the same name if they target separate files. The first entry keeps
its original key and subsequent entries can have a suffix such as `button#2`.

## Preview changes and inspect the project

```bash
npx regpick add ui button --dry-run
npx regpick update --diff
npx regpick update --check
npx regpick status
npx regpick doctor
```

Use `--dry-run` with `add` or `update` to see the file plan and new dependency
requests. Add `--diff` to compare current files with transformed registry content.
It implies `--dry-run`. A conflict in the preview remains unresolved until you
review the file. The patch can contain local source code, so review it before
sharing logs. Previews still run your configured registry and transform plugins.

In CI, `update --check` exits with code 0 when no updates are pending. It exits
with code 1 for pending changes or an error such as a failed registry request.

Use `status` for a local comparison against installed hashes. A modified file is
a normal part of customizing a component. Use `doctor` to check project state,
ownership, tracked files, missing registry dependencies, package declarations
and interrupted operations. The package check looks for declared names in
`package.json`. It does not inspect installed versions in `node_modules`. It exits with code 1 on
problems. Neither command contacts the original registries or runs recovery.

For files inside the project, both commands work even when the configuration
is broken. If a tracked path leads outside the project, Regpick reads the
configuration to verify `install.allowOutsideProject`. This can execute a
JavaScript or TypeScript configuration file. Regpick skips loading the plugin
modules listed in `plugins` during these checks.

## Pack a directory

```bash
npx regpick pack ./src/components/ui
```

This command reads the `.ts` and `.tsx` files directly inside the directory and
writes `registry.json` alongside them. You can provide an output file as a second
argument. Regpick creates its parent directory and calculates file references relative
to it. Use `--force` to replace an existing manifest. Review the dependency list before
distributing the manifest and its referenced files.
