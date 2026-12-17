---
title: Registry format
description: Check a shadcn build, pack a release for review or create a registry from TypeScript files.
---

A registry lists components and the files each one needs. Regpick reads shadcn-compatible manifests from disk or over HTTP.

Use [`validate ./registry.json --format shadcn`](/preview/#check-a-registry) to check a local document against the shadcn JSON Schema. Use `add --diff` to inspect how a selected item would install. A valid document can request unsupported global changes.

## Start a local registry

```bash frame=none wrap
npx regpick create registry team-ui
cd team-ui
npm install
npm test
npm run preview
```

The [creator](/commands_stories/#create-a-registry-or-plugin) writes a native manifest and a separate TypeScript utility. Open `label.ts` and change the implementation. Run `npm test` to validate the registry and `npm run preview` to see how the utility would install at `src/label.ts`. The `demo` alias in `regpick.config.json` points to `./registry.json`.

Keep the utility alongside the manifest when sharing this directory. From a sibling application, run `npx regpick preview add ../team-ui label --diff` to review the result with that application's configuration.

## Check a shadcn build

A complete registry can hide a missing dependency. Suppose `dialog` imports
`@/components/ui/button` and `command` depends on `dialog`. The catalog lists all
three items. A user who installs only `command` gets no `button` unless one of
the installed items declares it.

Build the registry from its source directory. Use the same namespace as the
applications that consume it.

```bash frame=none wrap
npx shadcn@4.24.1 build --output public/r
npx regpick validate public/r --format shadcn --registry @acme
```

Regpick reads `registry.json` and the built `<name>.json` files in that
directory. Each component is checked on its own with its declared local
dependencies. A missing import reports the file and specifier, the affected
installations and a suggested dependency if just one item provides the file.

In this example, add `"@acme/button"` to the `registryDependencies` array
on `dialog` in the source registry. Keep its other dependencies. A bare
`"button"` refers to `@shadcn/button`. Rebuild before checking again.

| Input | What Regpick checks |
| --- | --- |
| `validate registry.json --format shadcn` | One JSON document against its schema |
| `validate public/r --format shadcn` | Each built item with the files and packages declared for that installation |
| `validate @acme` | All items together in the current project |
| `add @acme/command --diff` | The proposed installation in a specific project |

Omit `--registry` when the index name already identifies the namespace.
For example, `acme` or `@acme` selects `@acme`, and `shadcn/ui` selects
`@shadcn`. Supply a complete index and local built items. Regpick does not
follow includes, pagination or file URLs in this check.

### Shared variables in Regpick 0.39.0

The shadcn build check compares `cssVars` in the index with the built item.
It reports conflicting values for one selector and variable within each
installation graph. `validate @acme` checks the combined catalog. Packing
preserves the supported `light` and `dark` maps in the release candidate. Regpick 0.45.0 also preserves the Tailwind v4 `theme` map.
Use [the consumer preview](/commands_stories/#shared-css-variables) to check
the actual stylesheet, local values and other installed owners.

### Try a built registry

Use [Regpick 0.37.0 or later](/getting-started/) and create an empty
`sample-r/` folder. Save the [index](/examples/height/registry.json) as
`sample-r/registry.json` and the [built button](/examples/height/regpick-button.json)
as `sample-r/regpick-button.json`. These files contain the height update from
the [tracking walkthrough](/preview/#review-a-candidate). You can run this
part without installing shadcn.

```bash frame=none wrap
npx regpick validate sample-r --format shadcn --json
npx regpick pack sample-r release.json --format shadcn
```

Expect one checked item, an empty `build.blocked` list and the same SHA-256
in both results. The index names the registry `demo`, so Regpick uses
`@demo`. If you tracked the original button in the walkthrough, use
`--candidate ./release.json` in place of `--candidate ./next.json` to
preview the merge. Keep `r/` unchanged until you apply the live update.

### Review a subset

```bash frame=none wrap
npx regpick validate public/r --format shadcn --registry @acme --select command --json
npx regpick pack public/r release.json --format shadcn --registry @acme --select command
```

The corrected subset contains `button`, `dialog` and `command`. Each must
pass independently. Omit `--select command` on both commands for a complete
review. Check `build.checked` against `build.total` before using a partial
result. A failed check exits with code 1. Review `build.blocked` and
`issues[].affected` to see which installations need a fix. Use the SDK to
read the same result in Node.js.

```ts frame=none wrap
import { createRegpick } from "regpick"

const client = createRegpick({ cwd: process.cwd() })
const result = await client.validate("public/r", {
  format: "shadcn",
  registry: "@acme",
  components: ["command"],
})
if (result.status === "error") throw new Error(result.error.message)
if (result.build) console.log(result.build.blocked, result.build.candidateId)
```

`pack` repeats the checks and writes a single JSON file. Use a fresh path for
each CI run. A failed check leaves an earlier file in place. Use `--force`
only to deliberately replace a candidate. Regpick checks the destination
before reading the build and again before publication. The SHA-256 of the resulting bytes
must match `build.candidateId` for the same inputs and options. The candidate
contains source code. Share it with the same care as the original registry.

Copy the partial candidate to a project already tracking `@acme/command`.
Limit the review to the matching item so other installed items are not
expected in this file.

```bash frame=none wrap
npx regpick update @acme/command --registry @acme --candidate ./release.json --merge --check --json
```

This [read-only review](/preview/#review-a-candidate) returns the same
`candidateId`. It can report different outcomes for different applications.
After publication, get a fresh [plan to apply](/preview/#apply-a-reviewed-update).

### What still needs a consumer test

The directory check runs offline with a conventional `src/` layout and
`@/components`, `@/components/ui`, `@/hooks` and `@/lib` aliases. It assumes
the project supplies `@/lib/utils`. It inspects literal module paths in
JavaScript and TypeScript, installation targets and declared package ranges.
It does not load executable project configuration or install packages.

External items are listed in `build.externalDependencies`. A missing local
module whose filename matches an external item is reported separately in
`build.externalImports` for verification. The file contents of other registries
are outside the candidate digest. [Compare their revisions](/preview/#compare-external-revisions)
in each project with Regpick 0.38.0 or later. Test the result with your own
aliases, dependencies, TypeScript compiler and runtime tests. The
[two-project example](https://github.com/akariworks-dev/regpick/tree/v0.89.0/examples/ci#build-one-candidate-for-two-projects)
shows one merge and one conflict for the same candidate.

## Supported registry sources

| Source | Example |
| --- | --- |
| A [named shadcn registry](/preview/#preview-two-public-registries) in `components.json` | `@acme` or `@acme/button` |
| A [configured alias](/configuration_reference/#example) | `ui` |
| A [registered source plugin](/configuration_reference/#plugins-and-typescript) | `company://ui` with an inline manifest |
| A folder containing `registry.json` | `./catalog` |
| A JSON file | `./catalog/registry.json` |
| An HTTP or HTTPS URL | `https://akariworks.dev/regpick/demo.json` |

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
| `jsonProperties` | [Shared JSON properties](#shared-json-properties) in native registries since 0.42.0. |
| `resources` | [Project-defined resources](#project-defined-resources) in native registries. Experimental since 0.44.0. |

Each file needs a `path`. Without inline `content` or a remote `url`, Regpick reads the file relative to the manifest. Set `target` to specify where it goes in the project. You can also [link to a separate component manifest](/how_to/#split-a-registry-into-component-manifests).

<details>
<summary>Paths, encoding and HTTP responses</summary>

Use forward slashes for portability. Local adapters also accept Windows separators in relative paths and manifest references. When a type maps to a folder, only the filename goes there. Give files with the same name distinct targets.

Remote references resolve against the containing URL and must use HTTP or HTTPS. Serve the full file with status `200`, even for empty files. Regpick rejects `204` and partial responses. A matching `304` can revalidate a cached copy.

Use UTF-8. Invalid byte sequences stop installation or caching. A byte order mark is optional in JSON and preserved in source files.

</details>

## Project-defined resources

**Experimental since 0.44.0.** Upgrade every application and CI job before adding
`resources` to a registry. Versions through 0.43.0 can ignore this field.

```json
{
  "name": "button",
  "files": [],
  "resources": [{ "kind": "acme:radius", "value": 8 }]
}
```

Put declarations on the component itself. A reference can rename the component.
Each entry has exactly two fields. Use a lowercase `namespace:name` with letters,
digits and hyphens. Both parts start with a letter. The namespaces `regpick`
and `shadcn` are reserved. Supply a string, finite number, boolean or `null`.
Remove the entry to release its requirements on update.

The project chooses a [resource definition](/configuration_reference/#resource-definitions)
for each kind. An unknown kind stops manifest loading. A manifest cannot select
a plugin module. Regpick resolves all declarations during `validate`, including
those in linked components. You can validate a registry before creating the
consumer files. Installation checks each target against the project configuration.
Named shadcn registries use their own format and reject these declarations. [Try two owners of one token](/configuration_reference/#try-a-shared-token-end-to-end) to see how partial updates and removal work.

## Shared JSON properties

**Requires Regpick 0.42.0 or later.** Upgrade all consumers and CI jobs
before enabling this feature. Older clients ignore the manifest field and
cannot read lockfile v5. The [0.89.0 release](/roadmap/#review-the-lockfile-diff) keeps v5 after the final JSON claim is removed.

A native Regpick item can request a single value in an existing JSON data file.
For example, the application can keep its own theme settings and let two
components share a radius. The application chooses which files to expose.

1. Create `tokens.json` with `{"theme":{"density":"compact"}}`.
2. Add the following setting to the project's `regpick.config.json`.

```json
{
  "install": { "jsonTargets": ["tokens.json"] }
}
```

3. Save this native manifest as `catalog.json`.

```json
{
  "items": [
    {
      "name": "button",
      "files": [],
      "jsonProperties": [
        { "path": "tokens.json", "pointer": "/theme/radius", "value": 8 }
      ]
    },
    {
      "name": "card",
      "files": [],
      "jsonProperties": [
        { "path": "tokens.json", "pointer": "/theme/radius", "value": 8 }
      ]
    }
  ]
}
```

4. Review the change and try releasing each owner in turn.

```bash
npx regpick validate ./catalog.json
npx regpick add ./catalog.json button card --diff
npx regpick add ./catalog.json button card --yes
npx regpick remove button --yes
npx regpick remove card --yes
```

The first removal keeps the shared radius. The second removes it only if
Regpick created the value and it still matches byte for byte. The original
density survives both removals. A matching value already present during
`add` or `track` stays under the application's control. A conflicting local
value blocks an incoming change even with `--overwrite`. Run `doctor --json`
to locate a `json_property_drift` issue.

### Scope and limits

- An allowed file must already exist inside the project. Use lowercase path
  segments with letters, digits, underscores or hyphens, beginning with a
  letter or digit, and a final `.json` extension. Symlinks, hidden paths,
  package manifests, Regpick state, `components.json` and TypeScript
  configuration are excluded. List only non-sensitive application data files.
- Each pointer uses a limited JSON Pointer syntax such as `/theme/radius`.
  Each key starts with an ASCII letter or underscore followed by letters,
  digits, underscores or hyphens. Prototype keys, arrays, escaped pointer
  segments and overlapping pointers are unsupported. Parent objects must exist.
- Supply a string, finite number, boolean or JSON `null`. To drop a requirement,
  remove it from `jsonProperties`. Use strict UTF-8 JSON with unique keys.
- The allowlist applies to `add`, `track` and `update`. Inspection and removal
  use recorded claims. Removing a path from the allowlist blocks future updates.
  It does not erase the existing record. Use `remove` to release it.
- `validate` checks registry claims without reading the consumer's JSON values.
  Preview the installation in each application to check the actual document.
  Named shadcn registries and shadcn builds do not support this extension.

## Check a manifest in your editor

If `registry.json` sits next to `package.json`, add `"$schema": "./node_modules/regpick/regpick.registry.schema.json"` at the top level. For `catalog/registry.json`, start the path with `../node_modules/` instead.

The bundled schema uses JSON Schema draft 2020-12. For a top-level array, associate it in your editor. Regpick ignores `$schema` and never fetches it.

The schema checks structure, names, file sources and dependency lists. Extra metadata is allowed. Run `validate` to check actual files and linked manifests.

## Validate before publishing

```bash frame=none wrap
npx regpick validate ./catalog
```

Regpick reads the source files and checks whether all components can be installed together. It catches missing dependencies, cycles, duplicate names, output collisions and incompatible package ranges.

For native manifests, validation checks each module's literal relative imports
against its destination and the files supplied by that component and its
transitive dependencies. A file in the author's working tree cannot fill a
gap in the published registry. A `missing_import` issue reports the specifier,
the affected components and a suggested dependency when the provider is unique.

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

Creates `registry.json` alongside the `.ts` and `.tsx` files directly inside the folder. Each filename without its extension must be unique.
For both native and shadcn manifests, `--force` allows replacement of a
regular file with the same contents Regpick saw before reading the inputs.
If Regpick detects a change or another process creates the destination,
it stops. Review the file before retrying.

Choose a separate `.json` file. Regpick rejects Git metadata, project state,
merge bases, `package.json`, npm lockfiles, `components.json`, Regpick JSON
configuration and TypeScript or JavaScript project configuration names.

To write the manifest elsewhere, pass an output path as the second argument.

```bash frame=none wrap
npx regpick pack ./src/components/ui ./catalog/registry.json
```

The manifest references files relative to its own directory. Keep those relative paths
intact when distributing the registry. Regpick parses TypeScript and TSX to estimate
dependencies from imports, re-exports, type references and direct `require()` and
`import()` calls with quoted paths. It ignores comments, JSX text and computed
paths. A file the parser cannot read stops the command before the manifest changes.

For example, given `button.tsx` and a `dialog.ts` that re-exports a symbol
from `./button`, packing adds `"registryDependencies": ["button"]` to
`dialog`. The same rule handles a `./button.js` specifier backed by
TypeScript. Repeated imports create one dependency. Packing stops before
replacing the manifest if a relative code import has no matching sibling,
has multiple possible providers or introduces a dependency cycle. Move
the required code into the packed directory or create a manifest by hand.

Review the detected packages before publishing. The parser cannot resolve custom
path aliases, infer versions or distinguish a local function named `require` from
the CommonJS loader. Add any dependencies that are only loaded at runtime.

## Import checks before writing

During `add` and `update`, Regpick checks proposed JS and TS writes after
transformations and merging. A literal relative import can resolve to
another planned file or to a regular project file, including an index
module. Named shadcn items also use the project’s mapped component,
UI, hook and library aliases. The configured utils helper is assumed to
be supplied by the app. A local provider keeps its existing ownership.
Regpick repeats the check when rebuilding a reviewed plan.

If a provider is missing, fix the registry dependencies or supply the local
module, then preview again. `--overwrite` cannot resolve a missing import.
Existing files without proposed writes are outside this check. A successful
`doctor` or `update --check` alone does not establish that the project compiles.

Computed specifiers, package exports, custom bundler aliases, asset loaders
and exported symbol types require the project's own checks. Use the
[TypeScript preview example](https://github.com/akariworks-dev/regpick/blob/main/examples/ci/typecheck.mjs)
to check compatible plans in memory.
