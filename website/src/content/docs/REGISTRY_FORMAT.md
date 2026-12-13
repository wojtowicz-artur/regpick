---
title: Registry format
description: Write a registry.json file, check its components and package a folder of TypeScript files.
---

A registry lists components and the files each one needs. Regpick reads shadcn-compatible manifests from disk or over HTTP.

Use [`validate ./registry.json --format shadcn`](/preview/#check-a-registry) to check a local document against the shadcn JSON Schema. Use `add --diff` to inspect how a selected item would install. A valid document can request unsupported global changes.

## Supported registry sources

| Source | Example |
| --- | --- |
| A [named shadcn registry](/preview/#preview-two-public-registries) in `components.json` | `@acme` or `@acme/button` |
| A folder containing `registry.json` | `./catalog` |
| A JSON file | `./catalog/registry.json` |
| An HTTP or HTTPS URL | `https://regpick.vercel.app/demo.json` |

<a id="registry-item-structure-shadcn-v2-compatible"></a>

## Regpick registry item structure

Save this as `catalog/registry.json`. The file contents are inline, so you can [validate it](#validate-before-publishing) as is.

```json
{
  "items": [
    {
      "name": "label",
      "type": "registry:util",
      "files": [
        {
          "path": "label.ts",
          "target": "src/label.ts",
          "content": "export const label = 'Item';"
        }
      ]
    }
  ]
}
```

You can also use a top-level array or a single component with `files`.

### Key properties

| Field | What it means |
| --- | --- |
| `name` | Unique component name. If omitted, Regpick uses `title`. Blank identifiers are invalid. |
| `type` | Selects an [output folder](/configuration_reference/#registry-and-paths). |
| `dependencies` and `devDependencies` | Package specs to install with approval. Flags aren’t allowed. |
| `registryDependencies` | Native catalogs use names in the same registry. Named shadcn sources resolve bare names to `@shadcn` and support qualified names. Missing dependencies and cycles block installation and updates. |
| `files` | Source files for the component. |

Each file needs a `path`. Without inline `content` or a remote `url`, Regpick reads the file relative to the manifest. Set `target` to specify where it goes in the project. You can also [link to a separate component manifest](/how_to/#split-a-registry-into-component-manifests).

<details>
<summary>Paths, encoding and HTTP responses</summary>

Use forward slashes for portability. Local adapters also accept Windows separators in relative paths and manifest references. When a type maps to a folder, only the filename goes there. Give files with the same name distinct targets.

Remote references resolve against the containing URL and must use HTTP or HTTPS. Serve the full file with status `200`, even for empty files. Regpick rejects `204` and partial responses. A matching `304` can revalidate a cached copy.

Use UTF-8. Invalid byte sequences stop installation or caching. A byte order mark is optional in JSON and preserved in source files.

</details>

## Check a manifest in your editor

If `registry.json` sits next to `package.json`, add `"$schema": "./node_modules/regpick/regpick.registry.schema.json"` at the top level. For `catalog/registry.json`, start the path with `../node_modules/` instead.

The bundled schema uses JSON Schema draft 2020-12. For a top-level array, associate it in your editor. Regpick ignores `$schema` and never fetches it.

The schema checks structure, names, file sources and dependency lists. Extra metadata is allowed. Run `validate` to check actual files and linked manifests.

## Validate before publishing

```bash frame=none wrap
npx regpick validate ./catalog
```

Regpick reads the source files and checks whether all components can be installed together. It catches missing dependencies, cycles, duplicate names, output collisions and incompatible package ranges.

Validation uses the project’s config, registry adapters and path resolvers. It skips transforms, installs and recovery. It ignores the project’s lockfile and package declarations and doesn’t query npm.

For CI, run `npx regpick validate ./catalog --json`.

| Status | Exit | Result |
| --- | --- | --- |
| `ok` | 0 | `componentCount` and `fileCount` |
| `issues_found` | 1 | Check the `issues` array. |
| `error` | 1 | Unreadable manifest, invalid structure or duplicate names. |

## The `pack` command

```bash frame=none wrap
npx regpick pack ./src/components/ui
```

Creates `registry.json` alongside the `.ts` and `.tsx` files directly inside the folder. Each filename without its extension must be unique. Pass `--force` to replace an existing manifest.

To write the manifest elsewhere, pass an output path as the second argument.

```bash frame=none wrap
npx regpick pack ./src/components/ui ./catalog/registry.json
```

The manifest references files relative to its own directory. Keep those relative paths
intact when distributing the registry. Regpick parses TypeScript and TSX to estimate
dependencies from imports, re-exports, type references and direct `require()` and
`import()` calls with quoted paths. It ignores comments, JSX text and computed
paths. A file the parser cannot read stops the command before the manifest changes.

Review the detected packages before publishing. The parser cannot resolve custom
path aliases, infer versions or distinguish a local function named `require` from
the CommonJS loader. Add any dependencies that are only loaded at runtime.
