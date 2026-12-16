import { Ajv2020 } from "ajv/dist/2020.js";
import { execa } from "execa";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { createRegistryJsonSchema } from "@/registry/jsonSchema.js";

const validate = new Ajv2020({ strict: true }).compile(createRegistryJsonSchema());

describe("portable registry manifests", () => {
  const cli = path.resolve("bin/regpick.js");
  let root: string;
  let publisher: string;
  let consumer: string;
  const source = "published components";
  const run = (cwd: string, ...args: string[]) =>
    execa("node", [cli, ...args, "--cwd", path.relative(root, cwd)], {
      cwd: root,
      env: { REGPICK_CACHE_DIR: path.join(root, "cache") },
    });
  const button = "export const Button = () => null;";

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "regpick-pack-"));
    publisher = path.join(root, "publisher");
    consumer = path.join(root, "consumer");
    await mkdir(path.join(publisher, source), { recursive: true });
    await mkdir(consumer);
    await writeFile(path.join(publisher, source, "button.tsx"), button);
    return () => rm(root, { force: true, recursive: true });
  });

  it("packs a standalone transitive component with literal local imports", async () => {
    await writeFile(
      path.join(publisher, source, "dialog.ts"),
      'export {Button} from "./button.js"\nexport type T=typeof import("./button")',
    );
    await writeFile(
      path.join(publisher, source, "command.ts"),
      'export const load=()=>import("./dialog")',
    );
    await run(publisher, "pack", source, "release.json");
    const manifest = path.join(publisher, "release.json");
    const data = JSON.parse(await readFile(manifest, "utf8"));
    expect(data.items).toMatchObject([
      { name: "button", registryDependencies: [] },
      { name: "command", registryDependencies: ["dialog"] },
      { name: "dialog", registryDependencies: ["button"] },
    ]);
    await run(publisher, "validate", manifest);
    await run(consumer, "add", manifest, "command", "--yes", "--offline");
    expect(await readFile(path.join(consumer, "src/components/ui/button.tsx"), "utf8")).toBe(
      button,
    );
    expect(await readFile(path.join(consumer, "src/components/ui/dialog.ts"), "utf8")).toContain(
      "./button.js",
    );
  }, 15000);

  it("leaves a previous manifest intact when a sibling is missing or cyclic", async () => {
    const manifest = path.join(publisher, source, "registry.json");
    await writeFile(manifest, "original");
    await writeFile(path.join(publisher, source, "dialog.ts"), 'export * from "./absent"');
    await expect(run(publisher, "pack", source, "--force")).rejects.toThrow(/dialog.ts.*absent/);
    await writeFile(path.join(publisher, source, "dialog.ts"), 'export * from "./button"');
    await writeFile(path.join(publisher, source, "button.tsx"), 'export * from "./dialog"');
    await expect(run(publisher, "pack", source, "--force")).rejects.toThrow(
      /button -> dialog -> button/,
    );
    expect(await readFile(manifest, "utf8")).toBe("original");
  });

  it("rejects a missing target even with overwrite, while accepting a project helper", async () => {
    const manifest = path.join(publisher, "registry.json");
    await writeFile(
      manifest,
      JSON.stringify({
        name: "dialog",
        files: [{ target: "src/dialog.ts", content: 'export * from "./button.js"' }],
      }),
    );
    const add = (...args: string[]) =>
      run(consumer, "add", manifest, "dialog", "--offline", "--yes", ...args);
    await expect(add("--overwrite")).rejects.toThrow(/dialog.ts.*button.js/);
    await expect(readFile(path.join(consumer, "regpick.lock.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await mkdir(path.join(consumer, "src"));
    await writeFile(path.join(consumer, "src/button.ts"), "export const button=1");
    await add();
    const lock = JSON.parse(await readFile(path.join(consumer, "regpick.lock.json"), "utf8"));
    expect(lock.components.dialog.files.map((file: { path: string }) => file.path)).toEqual([
      "src/dialog.ts",
    ]);
  });

  it.each(["default", "custom"] as const)(
    "packs, lists, installs and updates from a %s location",
    async (location) => {
      const custom = location === "custom";
      const output = custom ? "r/index.json" : path.join(source, "registry.json");
      await run(publisher, "pack", source, ...(custom ? [output] : []));
      const manifest = path.join(publisher, output);
      const content = await readFile(manifest, "utf8");
      expect(content).not.toContain("sourceMeta");
      expect(content).not.toContain(root);
      const packed = JSON.parse(content);
      expect(validate(packed), JSON.stringify(validate.errors)).toBe(true);
      expect(packed.items).toMatchObject([
        {
          name: "button",
          files: [{ path: custom ? "../published components/button.tsx" : "button.tsx" }],
        },
      ]);

      const address = custom
        ? path.relative(consumer, manifest)
        : pathToFileURL(path.dirname(manifest)).href;
      const list = await run(consumer, "list", address);
      expect(list.stdout).toContain("button");
      await run(consumer, "add", address, "button", "--yes");
      const installed = path.join(consumer, "src/components/ui/button.tsx");
      expect(await readFile(installed, "utf8")).toBe(button);
      await writeFile(path.join(publisher, source, "button.tsx"), button + "\n// next");
      await run(consumer, "update", "--yes");
      expect(await readFile(installed, "utf8")).toBe(button + "\n// next");
    },
    15000,
  );

  it("packs, previews and merges the same TSX imports without editing examples", async () => {
    const file = path.join(publisher, source, "button.tsx");
    const manifest = path.join(publisher, source, "registry.json");
    const original = `// import 'deleted-addon'
export const demo = "import { x } from '@/demo'";
import '@/setup';
const identity = <T,>(arg: T) => arg;
const element = <p>require('example-module')</p>;
export const load = () => import(/* lazy */ '@/ui/modal');
`;
    await writeFile(file, original);
    await run(publisher, "pack", source);
    expect(JSON.parse(await readFile(manifest, "utf8")).items[0].dependencies).toEqual([]);
    await writeFile(
      path.join(consumer, "regpick.config.json"),
      JSON.stringify({
        resolve: { aliases: { "@/": "./", "@/ui/": "./lib/" } },
      }),
    );
    const ui = path.join(consumer, "src/components/ui");
    await mkdir(path.join(ui, "lib"), { recursive: true });
    for (const local of ["setup.ts", "lib/modal.ts", "lib/sheet.ts"])
      await writeFile(path.join(ui, local), "export {}");
    await run(consumer, "add", manifest, "button", "--save-base", "--yes");
    const target = path.join(consumer, "src/components/ui/button.tsx");
    const transformed = original.replace("@/setup", "./setup").replace("@/ui/", "./lib/");
    expect(await readFile(target, "utf8")).toBe(transformed);
    const check = await run(consumer, "update", "--check", "--json");
    expect(JSON.parse(check.stdout).status).toBe("up_to_date");
    const custom = transformed.replace("deleted-addon", "local-example");
    await writeFile(target, custom);
    await writeFile(file, original.replace("modal", "sheet"));
    const result = await run(consumer, "update", "--diff", "--merge", "--json");
    expect(JSON.parse(result.stdout).components[0].files.details[0].action).toBe("merge");
    expect(await readFile(target, "utf8")).toBe(custom);
    await run(consumer, "update", "--merge", "--yes");
    expect(await readFile(target, "utf8")).toBe(custom.replace("modal", "sheet"));
  }, 15000);

  it("keeps the manifest and consumer files intact on an unreadable import", async () => {
    const file = path.join(publisher, source, "button.tsx");
    const manifest = path.join(publisher, source, "registry.json");
    await run(publisher, "pack", source);
    const before = await readFile(manifest, "utf8");
    await writeFile(file, "import { incomplete from '@/utils'");
    await expect(run(publisher, "pack", source, "--force")).rejects.toThrow(
      /imports in .*button.tsx/,
    );
    expect(await readFile(manifest, "utf8")).toBe(before);
    await writeFile(
      path.join(consumer, "regpick.config.json"),
      JSON.stringify({
        resolve: { aliases: { "@/": "./" } },
      }),
    );
    await expect(run(consumer, "add", manifest, "button", "--yes")).rejects.toThrow(
      /imports in .*button.tsx/,
    );
    await expect(
      readFile(path.join(consumer, "src/components/ui/button.tsx")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(path.join(consumer, "regpick.lock.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("rejects malformed UTF-8 before packing or installing and preserves the source BOM", async () => {
    const file = path.join(publisher, source, "button.tsx");
    const manifest = path.join(publisher, source, "registry.json");
    const invalid = Buffer.from([0xc3, 0x28]);
    await writeFile(file, invalid);
    await expect(run(publisher, "pack", source)).rejects.toThrow(/UTF-8.*button.tsx/);
    await expect(readFile(manifest)).rejects.toMatchObject({ code: "ENOENT" });
    await writeFile(manifest, '\uFEFF[{"name":"button","files":[{"path":"button.tsx"}]}]');
    await expect(run(consumer, "validate", manifest)).rejects.toThrow(/UTF-8/);
    await expect(run(consumer, "add", manifest, "button", "--yes")).rejects.toThrow(/UTF-8/);
    await expect(readFile(path.join(consumer, "regpick.lock.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await writeFile(file, "\uFEFF" + button);
    await run(consumer, "add", manifest, "button", "--yes");
    expect(await readFile(path.join(consumer, "src/components/ui/button.tsx"), "utf8")).toBe(
      "\uFEFF" + button,
    );
    await writeFile(
      manifest,
      Buffer.concat([Buffer.from('[{"name":"'), invalid, Buffer.from('"}]')]),
    );
    await expect(run(consumer, "list", manifest)).rejects.toThrow(/UTF-8/);
  }, 15000);

  it.each(["package.json", "regpick.config.json", "components.json", "tsconfig.app.json"])(
    "preserves %s even with --force",
    async (output) => {
      const file = path.join(publisher, output);
      await writeFile(file, "{}");
      await expect(run(publisher, "pack", source, output, "--force")).rejects.toThrow(/\.json/);
      expect(await readFile(file, "utf8")).toBe("{}");
    },
  );

  it("protects a manually edited manifest unless --force is explicit", async () => {
    const file = path.join(publisher, source, "registry.json");
    await writeFile(file, "custom registry");
    await expect(run(publisher, "pack", source)).rejects.toThrow(/already exists.*--force/);
    expect(await readFile(file, "utf8")).toBe("custom registry");
    await run(publisher, "pack", source, "--force");
    const result = await run(consumer, "list", pathToFileURL(file).href);
    expect(result.stdout).toContain("button");
  });

  it("returns an error for missing directories, duplicate names and invalid outputs", async () => {
    await expect(run(publisher, "pack", "not-here")).rejects.toThrow(/not-here/);
    await expect(
      run(publisher, "pack", source, path.join(source, "button.tsx"), "--force"),
    ).rejects.toThrow(/\.json/);
    expect(await readFile(path.join(publisher, source, "button.tsx"), "utf8")).toBe(button);
    await writeFile(path.join(publisher, source, "button.ts"), "other");
    await expect(run(publisher, "pack", source)).rejects.toThrow(/share the component name/);
    await expect(readFile(path.join(publisher, source, "registry.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("installs a single component manifest and reports unsupported JSON", async () => {
    const file = path.join(publisher, "component.json");
    await writeFile(
      file,
      JSON.stringify({
        name: "single",
        type: "registry:component",
        version: "1.2.3",
        files: [{ path: "single.ts", content: "single file" }],
      }),
    );
    await run(consumer, "add", file, "single", "--yes");
    expect(await readFile(path.join(consumer, "src/components/ui/single.ts"), "utf8")).toBe(
      "single file",
    );
    const lock = JSON.parse(await readFile(path.join(consumer, "regpick.lock.json"), "utf8"));
    expect(lock.components.single.version).toBe("1.2.3");
    await writeFile(file, JSON.stringify({ unexpected: true }));
    await expect(run(consumer, "list", file)).rejects.toThrow(/Unsupported manifest/);
  });
});
