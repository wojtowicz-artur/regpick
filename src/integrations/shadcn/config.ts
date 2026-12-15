import path from "node:path";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { itemPattern } from "@/domain/namespaces.js";
import type { ProjectFiles } from "@/sdk/RegistryAdapter.js";

type SettingsContext = {
  cwd: string;
  fs: Pick<ProjectFiles, "existsSync" | "readFile" | "readConfig">;
};

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && !!value && !Array.isArray(value);
}

export async function readDocument(ctx: SettingsContext, file: string) {
  const bytes = await ctx.fs.readFile(path.resolve(ctx.cwd, file));
  try {
    return parseJsonText(decodeUtf8(bytes));
  } catch {
    // JSON parsing errors can contain fragments of a private document.
    throw new Error("Invalid JSON in " + file);
  }
}

export function safeRelative(file: string) {
  return (
    !!file &&
    !file.includes("\0") &&
    !file.includes("\\") &&
    !path.win32.isAbsolute(file) &&
    !file.includes(":") &&
    !file.split("/").includes("..") &&
    !isGitMetadata(file)
  );
}

// Read data only. Don't import project code to resolve paths or guess
// whether a missing alias should point at the project root or at src.
async function readPaths(ctx: SettingsContext) {
  const inherited = new Map<string, string>();
  let external = false;
  async function settings(
    file: string,
    chain: string[],
  ): Promise<{
    base?: string;
    paths?: Record<string, unknown>;
    origin?: string;
  }> {
    if (chain.includes(file)) throw new Error("Circular compiler configuration: " + file);
    if (chain.length >= 16) throw new Error("Too many inherited compiler configurations.");
    const absolute = path.join(ctx.cwd, file);
    let bytes: string | Uint8Array;
    if (chain.length) {
      try {
        if (!ctx.fs.readConfig) throw new Error();
        bytes = await ctx.fs.readConfig(absolute);
      } catch {
        throw new Error(
          "Cannot read inherited configuration " + file + ". Check the file and avoid links.",
        );
      }
      inherited.set(file, computeHash(bytes));
    } else bytes = await ctx.fs.readFile(absolute);
    const errors: ParseError[] = [];
    const config: unknown = parseJsonc(decodeUtf8(bytes).replace(/^\uFEFF/, ""), errors, {
      allowTrailingComma: true,
    });
    if (errors.length || !object(config)) throw new Error("Invalid " + file);
    const opts = object(config.compilerOptions) ? config.compilerOptions : {};
    const dir = path.posix.dirname(file);
    if (opts.paths !== undefined && !object(opts.paths))
      throw new Error("Invalid compilerOptions.paths in " + file);
    const paths = object(opts.paths) ? opts.paths : undefined;
    const base =
      typeof opts.baseUrl === "string" ? path.resolve(ctx.cwd, dir, opts.baseUrl) : undefined;
    const parent = config.extends;
    // Do not load npm packages, external workspace files or executable configuration.
    // A project may still supply its own paths on top of a shared package preset.
    if (typeof parent !== "string" || !/^\.{1,2}\//.test(parent) || (paths && base))
      return { base, paths, origin: dir };
    const name = path.posix.join(dir, parent.endsWith(".json") ? parent : parent + ".json");
    if (!safeRelative(name) || /(^|\/)node_modules\//i.test(name)) {
      // A workspace preset outside this package must not prevent a separate
      // tsconfig.app.json or jsconfig.json from supplying local mappings.
      external = true;
      return { base, paths, origin: dir };
    }
    const previous = await settings(name, [...chain, file]);
    return {
      base: base ?? previous.base,
      paths: paths ?? previous.paths,
      origin: paths ? dir : previous.origin,
    };
  }
  for (const file of ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"]) {
    if (!ctx.fs.existsSync(path.join(ctx.cwd, file))) continue;
    const { base, paths, origin } = await settings(file, []);
    if (paths)
      return {
        base: base ?? origin ?? ".",
        paths,
        ...(inherited.size && { inheritedHash: computeHash(JSON.stringify([...inherited])) }),
      };
  }
  if (external)
    throw new Error(
      "Inherited compiler configuration must stay inside the project. Declare compilerOptions.paths locally.",
    );
  throw new Error(
    "Declare compilerOptions.paths for components.json aliases in tsconfig.json or jsconfig.json.",
  );
}

export async function projectSettings(ctx: SettingsContext) {
  if (!ctx.fs.existsSync(path.join(ctx.cwd, "components.json")))
    throw new Error("A shadcn registry name requires components.json in the project root.");
  const config = await readDocument(ctx, "components.json");
  if (!object(config)) throw new Error("Invalid components.json.");
  const style = config.style ?? "new-york";
  if (typeof style !== "string" || !itemPattern.test(style))
    throw new Error("Invalid style in components.json.");
  if (config.registries !== undefined && !object(config.registries))
    throw new Error("Invalid registries in components.json.");
  const registries = config.registries ?? {};
  const tailwind = object(config.tailwind) ? config.tailwind : {};
  const resolvedStyle = style === "new-york" && tailwind.config === "" ? "new-york-v4" : style;

  function location(scope: string, name: string) {
    if (scope === "@shadcn" && name === "registry" && !Object.hasOwn(registries, scope))
      return "https://ui.shadcn.com/r/index.json";
    const spec =
      registries[scope] ??
      (scope === "@shadcn" ? "https://ui.shadcn.com/r/styles/{style}/{name}.json" : undefined);
    if (spec === undefined) throw new Error("Missing registry " + scope + " in components.json.");
    if (object(spec) && Object.keys(spec).some((key) => key !== "url"))
      throw new Error(
        "Registry headers and parameters are unsupported for " + scope + ". Use a local mirror.",
      );
    const template = object(spec) ? spec.url : spec;
    const fail = () =>
      new Error(
        "Expected a public HTTP(S) URL or project-relative path with {name} and no credentials for " +
          scope +
          ".",
      );
    if (typeof template !== "string" || template.split("{name}").length !== 2) throw fail();
    const target = template.replace("{name}", name).replaceAll("{style}", resolvedStyle);
    if (/[{}$?#\\\s]/.test(target)) throw fail();
    if (/^https?:\/\//i.test(target)) {
      let url: URL;
      try {
        url = new URL(target);
      } catch {
        throw fail();
      }
      if (url.username || url.password || !template.match(/^https?:\/\/[^/{}]+\//i)) throw fail();
      return url.href;
    }
    if (!safeRelative(target)) throw fail();
    return target;
  }

  const layout = async () => {
    if (config.tsx === false || config.rtl || tailwind.prefix || tailwind.cssVariables === false)
      throw new Error(
        "Unsupported shadcn transform in components.json. Use TSX, CSS variables, no RTL and no Tailwind prefix.",
      );
    const values = config.aliases;
    if (!object(values)) throw new Error("Missing aliases in components.json.");
    const alias = (key: string, fallback?: string) => {
      const value = values[key] ?? fallback;
      if (
        typeof value !== "string" ||
        !safeRelative(value) ||
        value.endsWith("/") ||
        /\s/.test(value)
      )
        throw new Error("Invalid alias for " + key + " in components.json.");
      return value;
    };
    const components = alias("components");
    const utils = alias("utils");
    const aliases = {
      components,
      utils,
      ui: alias("ui", components + "/ui"),
      lib: alias("lib", path.posix.dirname(utils)),
      hooks: alias("hooks", path.posix.join(path.posix.dirname(components), "hooks")),
    };
    const { base, paths, inheritedHash } = await readPaths(ctx);
    const keys = Object.keys(paths).sort((a, b) => b.length - a.length);
    function expand(value: string) {
      const pattern = keys.find(
        (k) => k === value || (k.endsWith("/*") && value.startsWith(k.slice(0, -1))),
      );
      const rules = pattern && paths[pattern];
      if (!pattern || !Array.isArray(rules) || rules.length !== 1 || typeof rules[0] !== "string")
        throw new Error("Expected one compilerOptions.paths mapping for " + value + ".");
      const wildcard = pattern.endsWith("/*");
      if (!wildcard && rules[0].includes("*"))
        throw new Error("Unexpected wildcard in exact alias target for " + value + ".");
      const target = wildcard
        ? rules[0].replace("*", () => value.slice(pattern.length - 1))
        : rules[0];
      const absolute = path.resolve(ctx.cwd, base, target);
      const relative = path.relative(ctx.cwd, absolute).split(path.sep).join("/");
      if (!isProjectFile(ctx.cwd, absolute) || !safeRelative(relative) || relative.includes("*"))
        throw new Error("Unsafe alias target for " + value + ".");
      return relative;
    }
    const directory = (key: keyof typeof aliases) => expand(aliases[key]);
    const src = directory("components").startsWith("src/");
    // Only aliases owned by this adapter are meaningful here. The utils
    // helper is supplied by the host just as in shadcn build validation.
    function resolveAlias(value: string) {
      if (value === aliases.utils || !safeRelative(value) || /[?#]/.test(value.slice(1))) return;
      if (!Object.values(aliases).some((prefix) => value.startsWith(prefix + "/"))) return;
      return expand(value);
    }
    return {
      aliases,
      directory,
      src,
      ...(inheritedHash && { inheritedHash }),
      rsc: config.rsc !== false,
      resolveAlias,
    };
  };
  const cssPath = (theme = false) => {
    if (theme && tailwind.config !== "")
      throw new Error(
        "cssVars.theme requires Tailwind v4 with an empty tailwind.config in components.json.",
      );
    const css = tailwind.css;
    if (
      typeof css !== "string" ||
      !safeRelative(css) ||
      !css.endsWith(".css") ||
      [...css].some((c) => c < " ")
    )
      throw new Error("cssVars requires a project-relative tailwind.css in components.json.");
    return path.posix.normalize(css);
  };
  return { location, layout, cssPath, namespaces: Object.keys(registries) };
}

export type ShadcnLayout = Awaited<
  ReturnType<Awaited<ReturnType<typeof projectSettings>>["layout"]>
>;
