---
title: How-to guides
description: Try a local merge, use a registry folder, change import paths or install components in CI.
---

:::caution[Use Regpick 0.49.0]
[Install it in the project](/getting-started/) before running previews. Version 0.22.0 can ignore `--dry-run` and `--diff` and write files.
:::

## Try a local update

You’ll edit a file in two places, then merge the changes. Start with a fresh project and [Regpick installed](/getting-started/).

Save this as `catalog/registry.json`.

```json
{
  "items": [
    {
      "name": "label",
      "files": [{ "path": "label.ts", "target": "src/label.ts" }]
    }
  ]
}
```

Save the source as `catalog/label.ts`.

```ts
const prefix = "Item";

export function label(value: string) {
  return prefix + " " + value;
}
```

Check the registry and preview the file.

```bash frame=none wrap
npx regpick validate ./catalog
npx regpick add ./catalog label --diff
```

Install it with `--save-base` so Regpick keeps the original for comparison.

```bash frame=none wrap
npx regpick add ./catalog label --save-base
```

Make two edits.

- In `src/label.ts`, change `"Item"` to `"Task"`.
- In `catalog/label.ts`, change `value` to `value.trim()` on the return line. Leave `"Item"` alone.

```bash frame=none wrap
npx regpick status
npx regpick update label --merge --diff
```

The preview adds `.trim()` and keeps `"Task"`. Apply the merge.

```bash frame=none wrap
npx regpick update label --merge
```

Now `label(" 42 ")` returns `"Task 42"`. The file still shows up as `modified` because your prefix differs from the registry. A [removal preview](/commands_stories/#remove-components) will say `keep_modified`.

## Install a utility without React

Save <a href="/registry.json" download>the sample registry</a> as `registry.json` next to `package.json`.

```bash frame=none wrap
npx regpick list ./registry.json
npx regpick add ./registry.json format-date --dry-run
```

The registry also has a React hook. This command installs just the date formatter in `src/formatDate.ts` and saves the original for [future merges](/commands_stories/#merge-local-edits).

```bash frame=none wrap
npx regpick add ./registry.json format-date --save-base
```

## Install selected components in CI

Use <a href="/demo.json" download>demo.json</a> or your own registry. Name the components or pass `--all`. With the default policy, **`--yes` approves package installs and stops the entire plan on a file conflict.** Set [`install.overwritePolicy`](/configuration_reference/#installation) to `"skip"` to keep existing files. Use `--overwrite` only after reviewing the proposed replacements.

```bash frame=none wrap
npx regpick add ./demo.json button card --yes
```

## Target a package in a monorepo

Save <a href="/demo.json" download>demo.json</a> in `apps/frontend`.

```bash frame=none wrap
npx regpick add ./demo.json button --cwd=./apps/frontend --dry-run
```

Regpick looks for configuration there and resolves registry paths and output files from that directory. Use `init --cwd=./apps/frontend`
to create a package-specific config while keeping any parent config in place.

## Rewrite import paths

Suppose a component imports a utility from `@/lib/utils` and your project keeps it in
`~/src/helpers/utils`. Add this mapping to `regpick.config.json`.

```json
{
  "resolve": {
    "aliases": { "@/lib/utils": "~/src/helpers/utils" }
  }
}
```

Regpick applies the longest matching prefix once, before running transform plugins.
For example, with `@/` mapped to `./` and `@/ui/` mapped to `./components/`,
`import '@/ui/button'` becomes `import './components/button'`. The same
transformations apply to previews and updates.

The built-in transform reads JavaScript and TypeScript files, including JSX and TSX.
It rewrites quoted module paths in imports, re-exports, `import()` and direct
`require()` calls. Comments, example strings, JSX text and computed paths keep
their original contents. For other file formats, use a transform plugin.

## Use a local registry

Point Regpick at any folder containing `registry.json`.

```bash frame=none wrap
npx regpick list ./packages/ui/registry
```

To call it `ui`, add this to `regpick.config.json`.

```json
{
  "registry": {
    "sources": { "ui": "./packages/ui/registry" }
  }
}
```

Run `npx regpick list ui` to see the available items and
`npx regpick add ui` to select components.

[Create a registry from a folder of TypeScript files](/registry_format/#the-pack-command).

## Split a registry into component manifests

An item without inline files can point to a separate component JSON file.

```json
{
  "items": [{ "name": "card", "path": "./items/card.json" }]
}
```

The keys `path`, `url`, and `href` are supported. Each reference must resolve to one
component with a `files` array. Use the name in the catalog to give the component
an alias. Relative file paths inside the component resolve from its own JSON file.
Remote catalogs can only reference HTTP or HTTPS resources. Regpick rejects nested
references and duplicate names before installation.
