import { execa } from "execa";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const cli = (...args: string[]) =>
  execa(process.execPath, [bin, ...args, ...(args[0] === "remove" ? [] : ["--offline"])], { cwd });
const result = async (...args: string[]) => JSON.parse((await cli(...args, "--json")).stdout);
const write = (file: string, value: unknown) =>
  writeFile(path.join(cwd, file), typeof value === "string" ? value : JSON.stringify(value));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const config = {
  style: "new-york",
  rsc: false,
  tsx: true,
  tailwind: { config: "", cssVariables: true },
  aliases: {
    components: "~/blocks",
    ui: "~/design",
    utils: "~/shared/cn",
    lib: "~/lib",
    hooks: "~/hooks",
  },
  registries: { "@acme": { url: "./r/{name}.json" }, "@shadcn": "{style}/{name}.json" },
};
const ui = (name: string, content: string) => ({
  name,
  type: "registry:ui",
  files: [{ type: "registry:ui", path: "ui/" + name + ".tsx", content }],
});
const block = {
  name: "card",
  type: "registry:block",
  registryDependencies: ["button", "@acme/icon"],
  files: [
    {
      type: "registry:page",
      path: "blocks/card/page.tsx",
      target: "app/card/page.tsx",
      content: 'import { Card } from "@/registry/new-york/blocks/card/components/card"',
    },
    {
      type: "registry:component",
      path: "blocks/card/components/card.tsx",
      content:
        '"use client"\n\nimport { Button } from "@/registry/new-york/ui/button"\nimport { Icon } from "@/components/ui/icon"',
    },
    { type: "registry:lib", path: "blocks/card/lib/sizes.ts", content: "export const size = 14" },
    {
      type: "registry:hook",
      path: "hooks/use-card.ts",
      content: "export const useCard = () => true",
    },
    { type: "registry:component", path: "card.css", content: ".card { display: grid }" },
  ],
};
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-shadcn-"));
  await mkdir(path.join(cwd, "r"));
  await mkdir(path.join(cwd, "new-york-v4"));
  await write("components.json", config);
  await write("tsconfig.json", '// aliases\n{"compilerOptions":{"paths":{"~/*":["./src/*"],},},}');
  await write(
    "new-york-v4/button.json",
    ui("button", 'import { cn } from "cn"\nexport const Button = cn("sm")'),
  );
  await write(
    "r/icon.json",
    ui("icon", 'import { cn } from "@/lib/utils"\nexport const Icon = cn("icon")'),
  );
  await write("r/card.json", block);
  await write("r/registry.json", {
    items: [
      {
        name: "card",
        type: "registry:block",
        files: [{ path: "missing.tsx", type: "registry:component" }],
      },
    ],
  });
  return () => rm(cwd, { force: true, recursive: true });
});

it("separates the catalog from built items and resolves each named dependency once", async () => {
  const files = await readdir(cwd);
  expect((await result("list", "@acme")).components).toEqual([
    { name: "@acme/card", type: "registry:block", version: null },
  ]);
  expect(await result("validate", "@acme")).toMatchObject({
    status: "ok",
    componentCount: 3,
    fileCount: 7,
  });
  const preview = await result("add", "@acme/card", "--diff");
  expect(preview.components.map((item: { name: string }) => item.name)).toEqual([
    "@shadcn/button",
    "@acme/icon",
    "@acme/card",
  ]);
  expect(JSON.stringify(preview)).toContain("~/design/button");
  expect(await readdir(cwd)).toEqual(files);
  await cli("add", "@acme", "card", "--yes");
  expect(await read("src/app/card/page.tsx")).toContain("~/blocks/card");
  expect(await read("src/blocks/card.tsx")).toBe(
    'import { Button } from "~/design/button"\nimport { Icon } from "~/design/icon"',
  );
  expect(await read("src/blocks/card.css")).toContain("grid");
  expect(await read("src/lib/sizes.ts")).toContain("14");
  expect(await read("src/hooks/use-card.ts")).toContain("true");
  for (const name of ["button", "icon"])
    expect(await read("src/design/" + name + ".tsx")).toContain("~/shared/cn");
  expect(
    JSON.parse(await read(LOCKFILE_NAME)).components["@acme/card"].registryDependencies,
  ).toEqual(["@shadcn/button", "@acme/icon"]);
  expect(await result("update", "card", "--registry", "@acme", "--check")).toMatchObject({
    status: "up_to_date",
    scope: { components: 3, registries: 2 },
  });
  await expect(cli("remove", "button", "--yes")).rejects.toThrow(
    /@acme\/card requires @shadcn\/button/,
  );
  await write("new-york-v4/button.json", ui("button", "export const Button = 2"));
  await cli("update", "@acme/card", "--yes");
  expect(await read("src/design/button.tsx")).toContain("= 2");
  await cli("remove", "card", "--registry", "@acme", "--yes");
  expect(await read("src/design/button.tsx")).toContain("= 2");
}, 20000);

it("uses the built files even for --all and can keep a dependency without fetching it", async () => {
  await cli("add", "@acme", "--all", "--yes");
  await rm(path.join(cwd, "new-york-v4", "button.json"));
  expect(await result("update", "card", "--exclude", "button", "--check")).toMatchObject({
    status: "up_to_date",
  });
  expect(
    await result("update", "card", "--registry", "@acme", "--exclude", "@shadcn/button", "--check"),
  ).toMatchObject({
    status: "up_to_date",
    reason: "no_updates",
    scope: { components: 2, registries: 1 },
  });
  await expect(
    cli("update", "card", "--registry", "@acme", "--exclude", "@shadcn/typo", "--check"),
  ).rejects.toThrow(/Unknown installed/);
  await expect(cli("update", "@shadcn/button", "--registry", "@acme", "--check")).rejects.toThrow(
    /Unknown installed/,
  );
  await expect(cli("update", "@acme/card", "--exclude", "card", "--check")).rejects.toThrow(
    /both update and exclude/,
  );
  await expect(cli("update", "card", "--check")).rejects.toThrow(/Cannot read @shadcn\/button/);
});

it("uses the batch to resolve shorthand imports and keeps them stable on a scoped update", async () => {
  await write("components.json", { ...config, aliases: { ...config.aliases, ui: "~/blocks/ui" } });
  // The shorthand resolves to the local component until the UI item joins the batch.
  await mkdir(path.join(cwd, "src/blocks/ui"), { recursive: true });
  await write("src/blocks/other.ts", "export const Other = 0");
  await write("src/blocks/ui/user.ts", "export const User = 0");
  await write("src/blocks/ui/card.ts", "export const Card = 0");
  const code = [
    'import { Other } from "@/registry/design/other"',
    'import { User } from "#registry/design/ui/user"',
    'import { Card } from "#/components/ui/card"',
    'import { Thing } from "@/components"',
    'import { cn } from "cn"',
  ].join("\n");
  await write("r/first.json", ui("first", code));
  await write("r/other.json", ui("other", "export const Other = 1"));
  const one = await result("add", "@acme/first", "--diff");
  expect(one.components[0].files.details[0].diff).toContain('from "~/blocks/other"');
  await cli("add", "@acme/first", "@acme/other", "--yes");
  const file = await read("src/blocks/ui/first.tsx");
  expect(file).toBe(
    [
      'import { Other } from "~/blocks/ui/other"',
      'import { User } from "~/blocks/ui/user"',
      'import { Card } from "~/blocks/ui/card"',
      'import { Thing } from "~/blocks"',
      'import { cn } from "cn"',
    ].join("\n"),
  );
  expect(await result("update", "@acme/first", "--check")).toMatchObject({ reason: "no_updates" });
  expect((await result("track", "@acme/first", "--dry-run")).status).toBe("already_tracked");
  await cli("add", "@acme/first", "--overwrite", "--yes");
  expect(await read("src/blocks/ui/first.tsx")).toBe(file);
}, 15000);

it("does not retarget an existing import after a separate installation", async () => {
  await write("components.json", { ...config, aliases: { ...config.aliases, ui: "~/blocks/ui" } });
  // The shorthand resolves to the local component until the UI item joins the batch.
  await mkdir(path.join(cwd, "src/blocks/ui"), { recursive: true });
  await write("src/blocks/other.ts", "export const Other = 0");
  const code = 'import { Other } from "@/registry/design/other"';
  await write("r/first.json", ui("first", code));
  await write("r/other.json", ui("other", "export const Other = 1"));
  await cli("add", "@acme/first", "--yes");
  await cli("add", "@acme/other", "--yes");
  expect(await result("update", "--check")).toMatchObject({ reason: "no_updates" });
  await write("r/first.json", ui("first", code + "\nexport { Other }"));
  await cli("update", "--yes");
  expect(await read("src/blocks/ui/first.tsx")).toContain('from "~/blocks/other"');
}, 15000);

it("retains explicit registry:file targets in a block", async () => {
  await write("r/banner.json", {
    name: "banner",
    type: "registry:block",
    files: [
      {
        type: "registry:file",
        path: "blocks/banner/copy.json",
        target: "content/text.json",
        content: '{"title":"Welcome"}',
      },
    ],
  });
  const plan = await result("add", "@acme/banner", "--diff");
  expect(plan.components[0].files.details[0]).toMatchObject({
    action: "create",
    path: "src/content/text.json",
  });
  await cli("add", "@acme/banner", "--yes");
  expect(JSON.parse(await read("src/content/text.json"))).toEqual({ title: "Welcome" });
});

it("keeps local registry dependency semantics for a native manifest", async () => {
  await write("local.json", {
    items: [
      { name: "card", files: [], registryDependencies: ["button"] },
      ui("button", "export const local = 1"),
    ],
  });
  const preview = await result("add", "local.json", "card", "--diff");
  expect(preview.components.map((item: { name: string }) => item.name)).toEqual(["button", "card"]);
  expect(JSON.stringify(preview)).toContain("local = 1");
});

it.each(["css", "cssVars", "envVars", "tailwind", "font"])(
  "blocks %s even on a transitive item, without exposing values",
  async (field) => {
    const files = await readdir(cwd);
    await write("r/icon.json", {
      ...ui("icon", "export const Icon = 0"),
      [field]: { private: "do-not-display" },
    });
    const run = await execa(process.execPath, [bin, "add", "@acme/card", "--yes", "--offline"], {
      cwd,
      reject: false,
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("@acme/icon: " + field);
    expect(run.stderr).not.toContain("do-not-display");
    await expect(cli("add", "r/icon.json", "icon", "--yes")).rejects.toThrow(
      /Unsupported registry operations/,
    );
    expect(await readdir(cwd)).toEqual(files);
  },
);

it("rejects unknown, credentialed and indirect endpoints before a write", async () => {
  await expect(cli("add", "@missing/card", "--dry-run")).rejects.toThrow(
    /Missing registry @missing/,
  );
  for (const spec of [
    "https://user:token@example.org/{name}.json",
    "https://example.org/{name}.json?key=token",
    { url: "https://example.org/{name}.json", headers: { Authorization: "token" } },
  ]) {
    await write("components.json", { ...config, registries: { "@acme": spec } });
    const run = await execa(
      process.execPath,
      [bin, "add", "@acme/card", "--dry-run", "--json", "--offline"],
      { cwd, reject: false },
    );
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toMatch(/credentials|headers/);
    expect(run.stdout).not.toContain("token");
  }
  await write("components.json", config);
  await write("r/card.json", {
    ...block,
    registryDependencies: ["https://example.org/other.json"],
  });
  await expect(cli("add", "@acme/card", "--yes")).rejects.toThrow(/Direct or parameterized/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
}, 12000);

it("binds inherited compiler paths to the approved plan, including JSONC edits", async () => {
  await mkdir(path.join(cwd, "config"));
  await write("tsconfig.json", { extends: "./config/app" });
  await write("config/app.json", { extends: "./base.json" });
  const base = '// shared aliases\n{"compilerOptions":{"paths":{"~/*":["../src/*"],},},}';
  await write("config/base.json", base);
  await cli("add", "@acme/icon", "--yes");
  const target = "src/design/icon.tsx";
  const original = await read(target);
  expect(original).toContain("~/shared/cn");
  await write("r/icon.json", ui("icon", "export const Icon = 42"));
  const plan = await result("update", "@acme/icon", "--diff");
  expect(plan.planId).toMatch(/^[a-f0-9]{64}$/);
  await write("config/base.json", base + "\n");
  await expect(cli("update", "@acme/icon", "--expect-plan", plan.planId, "--yes")).rejects.toThrow(
    /no longer matches/,
  );
  expect(await read(target)).toBe(original);
  await write("config/base.json", base);
  await cli("update", "@acme/icon", "--expect-plan", plan.planId, "--yes");
  expect(await read(target)).toBe("export const Icon = 42");
}, 12000);

it("uses the nearest paths and resolves the inherited baseUrl from its declaring file", async () => {
  await mkdir(path.join(cwd, "config"));
  await write("config/base.json", {
    compilerOptions: { baseUrl: "../lib", paths: { "~/*": ["wrong/*"] } },
  });
  await write("tsconfig.json", {
    extends: "./config/base.json",
    compilerOptions: { paths: { "~/*": ["custom/*"] } },
  });
  await cli("add", "@acme/icon", "--yes");
  expect(await read("lib/custom/design/icon.tsx")).toContain("~/shared/cn");
});

it("stops on unsafe, cyclic or malformed inherited compiler settings before writing", async () => {
  await write("tsconfig.json", { extends: "./base.json" });
  await write("base.json", { extends: "./tsconfig.json" });
  const install = () => cli("add", "@acme/icon", "--yes");
  await expect(install()).rejects.toThrow(/Circular compiler/);
  await write("base.json", { extends: "../outside.json" });
  await expect(install()).rejects.toThrow(/inside the project/);
  await write("base.json", "not-json");
  await expect(install()).rejects.toThrow(/Invalid base.json/);
  await write("base.json", { compilerOptions: { paths: { "~/*": ["src/*"] } } });
  await symlink(path.join(cwd, "base.json"), path.join(cwd, "link.json"));
  await write("tsconfig.json", { extends: "./link.json" });
  await expect(install()).rejects.toThrow(/Cannot read inherited configuration/);
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
  expect(await readdir(cwd)).not.toContain("src");
}, 12000);

it("keeps local app mappings available when the workspace preset is outside the project", async () => {
  await write("tsconfig.json", { extends: "../../tsconfig.base.json" });
  await write("tsconfig.app.json", {
    compilerOptions: { paths: { "~/*": ["src/*"], "~/design": ["ui"] } },
  });
  await cli("add", "@acme/icon", "--yes");
  expect(await read("ui/icon.tsx")).toContain("~/shared/cn");
});

it("never substitutes a character from an exact alias into a wildcard destination", async () => {
  await write("tsconfig.json", {
    compilerOptions: { paths: { "~/*": ["src/*"], "~/design": ["ui/*"] } },
  });
  await expect(cli("add", "@acme/icon", "--yes")).rejects.toThrow(/Unexpected wildcard/);
  expect(await readdir(cwd)).not.toContain("ui");
});

it("rejects a name mismatch, an unbuilt item and ambiguous paths", async () => {
  await write("r/card.json", ui("other", ""));
  await expect(cli("add", "@acme/card", "--yes")).rejects.toThrow(
    /Expected an item named @acme\/card/,
  );
  await write("r/card.json", { ...block, files: [{ type: "registry:ui", path: "ui/card.tsx" }] });
  await expect(cli("add", "@acme/card", "--yes")).rejects.toThrow(/built registry item/);
  await write("tsconfig.json", { compilerOptions: { paths: { "~/*": ["src/*", "other/*"] } } });
  await expect(cli("add", "@acme/card", "--yes")).rejects.toThrow(
    /one compilerOptions.paths mapping/,
  );
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it.each(["cn", "cn@0.5.2"])(
  "uses %s as declared but keeps pre-0.36 locks on the utils alias",
  async (spec) => {
    const button = "src/design/button.tsx";
    const content =
      'import { cn } from "cn"\nexport { cn as utils } from "@/lib/utils"\nexport const tone = cn("sm")\n';
    const manifest = { ...ui("button", content), dependencies: [spec] };
    await write("new-york-v4/button.json", manifest);
    await write("package.json", { private: true, dependencies: { cn: "0.5.2" } });
    await cli("add", "@shadcn/button", "--yes");
    const expected = content.replace("@/lib/utils", "~/shared/cn");
    expect(await read(button)).toBe(expected);
    const lock = JSON.parse(await read(LOCKFILE_NAME));
    const file = lock.components["@shadcn/button"].files[0];
    expect(file.shadcnTransform).toEqual({ cn: "declared" });
    expect((await result("update", "--check")).reason).toBe("no_updates");

    const legacy = expected.replace('from "cn"', 'from "~/shared/cn"');
    delete file.shadcnTransform;
    file.hash = computeHash(legacy);
    await write(LOCKFILE_NAME, lock);
    const before = await read(LOCKFILE_NAME);
    for (const local of [
      legacy,
      legacy.replace("sm", "lg"),
      legacy.replace("~/shared/cn", "~/custom"),
    ]) {
      await write(button, local);
      expect((await result("update", "--check", "--merge")).reason).toBe("no_updates");
      expect((await result("track", "@shadcn/button", "--dry-run")).status).toBe("already_tracked");
      expect(await read(button)).toBe(local);
      expect(await read(LOCKFILE_NAME)).toBe(before);
    }
    await write(button, legacy);
    manifest.files[0].content = content.replace("sm", "lg");
    await write("new-york-v4/button.json", manifest);
    await cli("update", "--yes");
    expect(await read(button)).toBe(legacy.replace("sm", "lg"));
  },
  20000,
);

it("checks UI imports against the planned files and the consumer, including on replay", async () => {
  const code = 'import { Button } from "@/registry/design/ui/button"\nexport const Dialog = Button';
  const dialog = ui("dialog", code);
  await write("r/dialog.json", dialog);
  await write("r/command.json", {
    ...ui("command", "export const Command = 1"),
    registryDependencies: ["@acme/dialog"],
  });
  await expect(cli("add", "@acme/command", "--dry-run")).rejects.toThrow(
    /dialog.tsx.*~\/design\/button/,
  );
  await expect(cli("add", "@acme/dialog", "--yes")).rejects.toThrow(/registryDependencies/);
  await expect(read(LOCKFILE_NAME)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(read("src/design/dialog.tsx")).rejects.toMatchObject({ code: "ENOENT" });

  await mkdir(path.join(cwd, "src/design/button"), { recursive: true });
  const local = "src/design/button/index.ts";
  await write(local, "export const Button = 2");
  await cli("add", "@acme/dialog", "--yes");
  expect(await read(local)).toBe("export const Button = 2");
  const original = await read("src/design/dialog.tsx");
  await write("r/dialog.json", ui("dialog", code + "\n// revision"));
  const plan = await result("update", "--dry-run");
  expect(plan.planId).toBeTruthy();
  await rm(path.join(cwd, local));
  await expect(cli("update", "--expect-plan", plan.planId, "--yes")).rejects.toThrow(/button/);
  expect(await read("src/design/dialog.tsx")).toBe(original);
  await write("r/dialog.json", {
    ...ui("dialog", code + "\n// revision"),
    registryDependencies: ["button"],
  });
  await cli("update", "--yes");
  expect(await read("src/design/button.tsx")).toContain("export const Button");
}, 20000);
