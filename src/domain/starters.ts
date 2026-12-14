import type { PluginTemplate } from "./models/intent.js";
import { ValidationError } from "@/core/errors.js";

export type Template = "registry" | PluginTemplate;

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const label = "export function label(value: string) {\n  return value.trim();\n}\n";
const file = { path: "label.ts", target: "src/label.ts" };

function pluginFiles(kind: PluginTemplate, name: string) {
  const api = { source: "Source", transform: "Transform", resource: "Resource" }[kind];
  const header = `import { define${api} } from "regpick/plugin";

export default define${api}({
  name: "${kind === "resource" ? name + ":radius" : name}",
  version: "1",
`;
  const test = `import assert from "node:assert/strict";
import { test${api} } from "regpick/plugin";
import plugin from "./plugin.mjs";

`;
  switch (kind) {
    case "source":
      return {
        "plugin.mjs":
          header +
          `  scheme: "${name}",
  async load(locator) {
    if (locator !== "${name}://catalog") throw new Error("Unknown catalog");
    return JSON.stringify({
      items: [{
        name: "label",
        files: [{
          path: "label.ts",
          target: "src/label.ts",
          content: ${JSON.stringify(label)},
        }],
      }],
    });
  },
});
`,
        "plugin.test.mjs":
          test +
          `const locator = "${name}://catalog";
assert.deepEqual(await testSource(plugin, { locator }), ["label"]);
await assert.rejects(testSource(plugin, { locator: "${name}://missing" }));
`,
      };
    case "transform":
      return {
        "plugin.mjs":
          header +
          `  transform({ path, content }) {
    if (!path.endsWith(".ts")) return null;
    return "// From ${name}\\n" + content;
  },
});
`,
        "plugin.test.mjs":
          test +
          `const input = { component: "label", path: "label.ts", content: "export {}" };
assert.equal(await testTransform(plugin, input), "// From ${name}\\nexport {}");
assert.equal(await testTransform(plugin, { ...input, path: "theme.css" }), null);
`,
      };
    case "resource":
      return {
        "plugin.mjs":
          header +
          `  resolve({ value }) {
    if (!Number.isInteger(value) || value < 0 || value > 64) {
      throw new Error("Expected an integer radius from 0 to 64");
    }
    return [
      { kind: "json-property", path: "tokens.json", pointer: "/theme/radius", value },
      { kind: "css-variable", path: "theme.css", selector: ":root", name: "--radius", value: value + "px" },
    ];
  },
});
`,
        "plugin.test.mjs":
          test +
          `const input = { component: "label", value: 8 };
assert.deepEqual(await testResource(plugin, input), [
  { kind: "json-property", path: "tokens.json", pointer: "/theme/radius", value: 8 },
  { kind: "css-variable", path: "theme.css", selector: ":root", name: "--radius", value: "8px" },
]);
await assert.rejects(testResource(plugin, { ...input, value: -1 }), /integer/);
`,
      };
  }
}

const guides = {
  registry:
    "Edit label.ts to change the example utility. Add more items to registry.json and keep file paths relative to that manifest. Distribute the source files with it.",
  source:
    "The source returns an inline manifest for one locator. Edit load in plugin.mjs to change the items. Keep file contents inline.",
  transform:
    "The transform adds a banner to TypeScript files. Change transform in plugin.mjs and update the expected output in plugin.test.mjs.",
  resource:
    "The resolver maps a radius to a CSS variable and a JSON property. Edit the value in registry.json. The project allows writes to theme.css and tokens.json in regpick.config.json.",
};

export function starterFiles(kind: Template, name: string, version: string) {
  if (
    !/^[a-z][a-z0-9-]{0,63}$/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|regpick|shadcn|http|https|file|components)$/.test(name)
  )
    throw new ValidationError({
      message:
        "Choose a non-reserved directory name with 1–64 lowercase letters, digits or hyphens, starting with a letter.",
    });
  const plugin = kind !== "registry";
  const resource = kind === "resource";
  const source = kind === "source" ? name + "://catalog" : "./registry.json";
  const files: Record<string, string> = {
    "package.json": json({
      name,
      private: true,
      type: "module",
      scripts: {
        test: (plugin ? "node plugin.test.mjs && " : "") + "regpick validate demo --offline",
        preview: "regpick preview add demo label --diff --offline",
      },
      devDependencies: { regpick: version },
    }),
    "regpick.config.json": json({
      registry: { sources: { demo: source } },
      ...(plugin && { plugins: ["./plugin.mjs"] }),
      ...(resource && { install: { cssTargets: ["theme.css"], jsonTargets: ["tokens.json"] } }),
    }),
  };
  if (kind !== "source") {
    files["label.ts"] = label;
    files["registry.json"] = json({
      name,
      items: [
        {
          name: "label",
          type: "registry:util",
          files: [file],
          ...(resource && { resources: [{ kind: name + ":radius", value: 8 }] }),
        },
      ],
    });
  }
  if (resource) {
    files["tokens.json"] = json({ theme: {} });
    files["theme.css"] = ":root {\n}\n";
  }
  if (plugin) Object.assign(files, pluginFiles(kind, name));
  files["README.md"] = `# ${name}

${guides[kind]}

## Run locally

Requires Node.js 22.13.0 or later. Run these commands in this directory.

    npm install
    npm test
    npm run preview

The demo alias in regpick.config.json points to ${source}. Preview leaves the project unchanged. To install the sample, run the following commands.

    npx regpick add demo label
    npx regpick status
${plugin ? "\nPlugins are experimental and run as trusted code. Review plugin.mjs before use. Increment the plugin version when its behavior changes.\n" : ""}`;
  return files;
}
