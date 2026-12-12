---
title: Registry Format
---

This reference covers [Regpick 0.34.0](/getting-started/). See the [upgrade notes](/changelog/#upgrading-from-0220) if you use an older version.

`regpick` uses a registry format compatible with **shadcn-ui v2**. However, it extends the way you can serve and define registries to allow more flexible local development and directory-based structures.

## Supported Registry Sources

You can provide a registry source in three ways:

1. **HTTP URL**: A fully qualified remote URL serving a `registry.json` (e.g., `https://ui.shadcn.com/r`).
2. **Local File**: A path to a local `.json` file containing the registry definition (e.g., `./my-registry/registry.json`).
3. **Local directory** containing a `registry.json` manifest. The CLI resolves local file paths relative to that manifest.

## Registry Item Structure (shadcn v2 compatible)

A registry can be an object with an `items` array, a top-level array, or a single
component object with a `files` array. The following button declares a package
dependency and a custom output path.

```json
{
  "name": "button",
  "title": "Button",
  "description": "A button component.",
  "type": "registry:component",
  "dependencies": ["@radix-ui/react-slot"],
  "devDependencies": [],
  "registryDependencies": [],
  "files": [
    {
      "path": "ui/button.tsx",
      "type": "registry:component",
      "target": "components/ui/button.tsx"
    }
  ]
}
```

### Key properties

- `name` identifies the component within a registry. When omitted, Regpick uses
  `title`. Each selected component and its dependencies need a nonblank identifier.
- `type`: Used to determine the target installation folder based on your `resolve.targets` configuration.
- `dependencies` & `devDependencies`: Packages that `regpick` will automatically prompt to install.
- `registryDependencies` lists other component names from the same registry.
  Both `add` and `update` check for empty references, missing names and cycles.
- `files`: The source files for the component.
  - `path` is relative to the manifest containing the file. Use forward slashes
    for portability. The built-in local adapters also accept Windows separators
    in relative paths, including references to other manifests. When a file
    type maps to a directory, only the filename goes into that directory.
    For example, `icons/check.ts` and `icons\\check.ts` in JSON both map to
    `check.ts`. Set distinct targets for files that share a name.
  - `target` (optional): If `registry.preferManifestTarget` is enabled in your config, `regpick` will use this path instead of the one inferred from `resolve.targets`.
  - `url` (optional) points to raw file content for HTTP registries. Remote
    manifests resolve references and files relative to the containing URL.
    Resolved URLs must use HTTP or HTTPS. Serve the full file with status
    `200`, even when the file is intentionally empty. Regpick rejects a
    `204` or a partial response. A matching `304` can revalidate a cached copy.
  - `content` (optional): You can embed the file contents directly as a string to avoid additional network/file reads.

An entry can also reference a separate component JSON using `path`, `href` or
`url`. See [how to split a registry into component manifests](/how_to/#split-a-registry-into-component-manifests).

Use UTF-8 for manifests and source files. The built-in adapters reject invalid
byte sequences before installing or caching the content. They accept an
optional byte order mark in JSON and preserve it in source files.

## Check a manifest in your editor

The package exports `regpick/regpick.registry.schema.json` (JSON Schema draft
2020-12). If Regpick is installed locally and `registry.json` sits next to
`package.json`, use this example to enable completions and validation.

```json
{
  "$schema": "./node_modules/regpick/regpick.registry.schema.json",
  "items": [
    {
      "name": "label",
      "files": [
        { "path": "label.ts", "content": "export const label = 'Item';" }
      ]
    }
  ]
}
```

Adjust the path relative to the manifest. For a top-level array, associate
the schema with the file in your editor settings. Regpick ignores the
`$schema` field and never fetches it.

The schema checks the built-in manifest shapes, item names, file sources and
dependency lists. Extra metadata is allowed. Run `validate` to resolve linked
manifests, read the files and check how the components work together.

## Validate before publishing

```bash
npx regpick validate ./catalog
npx regpick validate ./catalog/registry.json --json
npx regpick validate https://example.com/registry.json
```

Pass one registry alias, directory, local manifest or remote URL. Regpick
loads referenced manifests, checks for duplicate names, resolves component
dependencies and reads each source file. It checks that all items can be
installed together under the current target settings. This catches cycles,
missing dependencies, colliding output paths and incompatible package ranges.

Validation uses the project's configuration, registry adapters and path
resolvers. It skips transforms, package installation and recovery. It ignores
the current lockfile and package declarations, so a dependency already
installed in the author's project cannot hide a conflict in the registry.
Package compatibility is based on the declared specifications. Regpick does
not query npm for published versions.

In CI, use `--json` and check the exit code. A successful check returns 0
and includes `componentCount` and `fileCount`. When the registry loads but
checks fail, Regpick returns 1 with `status: "issues_found"` and an `issues`
array. Review the first cycle or target error, fix it, and rerun the check.
An unreadable manifest, invalid structure or duplicate name stops loading
and returns 1 with `status: "error"`.

## The `pack` command

```bash
regpick pack ./src/components/ui
regpick pack ./src/components/ui ./catalog/registry.json
```

The first command writes `registry.json` next to the source files. The second writes
to a custom location relative to the working directory. Both commands include the
`.ts` and `.tsx` files directly inside the input directory. Each filename without its
extension must be unique. Pass `--force` to replace an existing manifest.

The manifest references files relative to its own directory. Keep those relative paths
intact when distributing the registry. Regpick parses TypeScript and TSX to estimate
dependencies from imports, re-exports, type references and direct `require()` and
`import()` calls with quoted paths. It ignores comments, JSX text and computed
paths. A file the parser cannot read stops the command before the manifest changes.

Review the detected packages before publishing. The parser cannot resolve custom
path aliases, infer versions or distinguish a local function named `require` from
the CommonJS loader. Add any dependencies that are only loaded at runtime.
