---
title: How-to Guides
---

:::caution[Before running these examples]
[Install Regpick 0.34.0](/getting-started/) in the project where you run these examples. Regpick 0.22.0 can ignore `--dry-run` and `--diff` and still write files.
:::

## Try a local update

Start in an empty project directory with Node.js 20.12.0 or newer. This
example uses a local registry and a single TypeScript file. It needs no
framework, project configuration or extra component dependencies.

Create a `catalog` directory and save this manifest as `catalog/registry.json`.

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

Save the original source as `catalog/label.ts`.

```ts
const prefix = "Item";

export function label(value: string) {
  return prefix + " " + value;
}
```

Check the registry and preview the file. The last command asks you to
confirm installation and saves a private [merge base](/commands_stories/#merge-local-edits).

```bash
npx regpick validate ./catalog
npx regpick add ./catalog label --diff
npx regpick add ./catalog label --save-base
```

Change `"Item"` to `"Task"` in your installed copy, `src/label.ts`. Then
simulate an upstream change in `catalog/label.ts` by replacing the return
line with `return prefix + " " + value.trim();`. Leave the original prefix
in the catalog.

```bash
npx regpick status
npx regpick update label --merge --diff
npx regpick update label --merge
npx regpick doctor
```

The preview adds `.trim()` and keeps your local prefix. After the update,
`label(" 42 ")` returns `"Task 42"`. The file still appears as `modified` in
`status` because your prefix differs from the registry. Run
`npx regpick remove label --dry-run --json` to see the `keep_modified`
decision without removing the component.

## Install selected components in CI

Choose a source and the components explicitly so the CLI can run without waiting for input.
For example, if the registry has a `button` and a `card`, run the following command.

```bash
npx regpick add ./catalog/registry.json --select=button,card --yes
```

Use `--all` in place of `--select` to install every item. The `--yes` flag approves
dependency installation and overwrites files when the policy is `"prompt"`.
Set `install.overwritePolicy` to `"skip"` to keep existing files.

## Target a package in a monorepo

```bash
npx regpick add ui --cwd=./apps/frontend
```

Regpick looks for configuration starting in `apps/frontend`. It resolves relative
registry paths and output files from that directory. Use `init --cwd=./apps/frontend`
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

A folder with a `registry.json` file works fine. Point Regpick at the folder to see what’s in it.

```bash
npx regpick list ./packages/ui/registry
```

If you use that folder a lot, give it a shorter name in your config.

```json
{
  "registry": {
    "sources": { "my-local-registry": "./packages/ui/registry" }
  }
}
```

Run `npx regpick list my-local-registry` to see the available items and
`npx regpick add my-local-registry` to select components.

Generate a registry for the TypeScript files in a directory and inspect it.

```bash
npx regpick pack ./src/components/ui
npx regpick list ./src/components/ui
```

By default, the manifest is `./src/components/ui/registry.json`. To place it in a separate
directory, run `npx regpick pack ./src/components/ui ./catalog/registry.json`. Paths in
the manifest are relative to its location. Add `--force` when you intend to replace an
existing manifest.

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
