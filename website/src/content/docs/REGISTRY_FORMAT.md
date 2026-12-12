---
title: Registry Format
---

`regpick` uses a registry format compatible with **shadcn-ui v2**. However, it extends the way you can serve and define registries to allow more flexible local development and directory-based structures.

## Supported Registry Sources

You can provide a registry source in three ways:

1. **HTTP URL**: A fully qualified remote URL serving a `registry.json` (e.g., `https://ui.shadcn.com/r`).
2. **Local File**: A path to a local `.json` file containing the registry definition (e.g., `./my-registry/registry.json`).
3. **Local directory** containing a `registry.json` manifest. The CLI resolves local file paths relative to that manifest.

## Registry Item Structure (shadcn v2 compatible)

Place each item in the manifest's `items` array or a top-level array. For example, a button can declare a package dependency and a custom output path.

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

- `name`: The unique identifier for the component.
- `type`: Used to determine the target installation folder based on your `resolve.targets` configuration.
- `dependencies` & `devDependencies`: Packages that `regpick` will automatically prompt to install.
- `files`: The source files for the component.
  - `path`: The path relative to the registry root (or the file itself if local).
  - `target` (optional): If `registry.preferManifestTarget` is enabled in your config, `regpick` will use this path instead of the one inferred from `resolve.targets`.
  - `url` (optional): A URL pointing to the raw file content for HTTP registries.
  - `content` (optional): You can embed the file contents directly as a string to avoid additional network/file reads.

## The `pack` command

```bash
regpick pack ./src/components/ui ./src/components/ui/registry.json
```

The command creates a manifest with entries for the `.ts` and `.tsx` files directly inside
the input directory. It references source files by name, so distribute the manifest together
with those files. Check the detected dependencies, especially when using custom import
aliases, dynamic imports, or `require`.
