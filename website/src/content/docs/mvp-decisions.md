---
title: Prototype decisions (archive)
pagefind: false
prev: false
next: false
---

:::caution[Historical behavior only]
The prototype rules below are obsolete. In current releases, `add --yes` with the default policy stops on a conflicting file. See [installation options](/configuration_reference/#installation), [offline operation](/commands_stories/#work-offline) and [recovery](/how_to/#recover-after-an-interrupted-write).
:::

These notes record the original prototype decisions. See the [architecture guide](/architecture/) for current behavior and the [configuration reference](/configuration_reference/) for options and migration instructions.

## 1) Configuration

The CLI derives the JSON schema from the same model it uses to validate configuration.
Registry settings live under `registry`, paths and aliases under `resolve`, and installation
settings under `install`. The top-level `plugins` array configures extensions.

## 2) `registry.json` support scope (MVP)

- Supported inputs:
  - top-level object with `items[]`,
  - top-level array of items,
  - single item JSON with `files[]`.
- Supported `items[]` entries:
  - inline entries containing `files[]`,
  - references via `url` / `href` / `path` to separate item JSON files.

## 3) Target path priority

Order used by installer:

1. `file.target` from manifest if `registry.preferManifestTarget = true`,
2. `resolve.targets[itemType] + basename(file.path)` if mapped,
3. `file.target` if present and not already used,
4. fallback `src/<basename>`.

## 4) Overwrite behavior

- `install.overwritePolicy = prompt`: per-file interactive choice (`overwrite` / `skip` / `abort`).
- `install.overwritePolicy = overwrite`: overwrite silently.
- `install.overwritePolicy = skip`: skip existing files.
- The prototype treated `--yes` as approval to overwrite under its default policy. Current releases stop on conflicts by default.

## 5) Dependency installation rules

- Candidate deps come from selected item `dependencies` and `devDependencies`.
- Existing declarations are read from project `package.json`.
- Missing packages can be installed after prompt.
- Package manager detection:
  - `pnpm-lock.yaml` -> `pnpm`,
  - `yarn.lock` -> `yarn`,
  - `package-lock.json` -> `npm`,
  - fallback `npm`.

## 6) Offline/cache for MVP

- No cache layer in MVP.
- Rationale: keep prototype minimal and deterministic.

## 7) Path security

- Writes outside the project root are blocked by default.
- Can be relaxed with `install.allowOutsideProject: true` for advanced use.
- Relative traversal (`../`) is effectively blocked by absolute path boundary check.

## 8) Versioning policy for MVP

- Config schema is versioned by package release (`regpick` semver).
- For MVP, no separate manifest protocol version pinning beyond compatibility parser logic.

## 9) Runtime adapters and error model

The CLI uses Effect services for the filesystem, HTTP, prompts, registry access,
package installation, and persistence. The composition root in
`src/bootstrap.ts` provides the implementations.
The `add` and `update` workflows share file preparation and journaled writes.
Errors are mapped to `AppError` in `src/core/errors.ts`.
