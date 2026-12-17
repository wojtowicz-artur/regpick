import path from "node:path";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { itemPattern } from "@/domain/namespaces.js";
import { Effect } from "effect";
import type { RegistryError } from "@/core/errors.js";
import type { RegistryContext } from "@/registry/port.js";
import { checked, invalid } from "./errors.js";

type SettingsContext = Pick<RegistryContext, "cwd" | "fs">;

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && !!value && !Array.isArray(value);
}

const readFile = (ctx: SettingsContext, file: string) =>
  ctx.fs
    .readFile(path.resolve(ctx.cwd, file))
    .pipe(Effect.mapError((error) => invalid(error.message)));

export const readDocument = Effect.fnUntraced(function* (ctx: SettingsContext, file: string) {
  const bytes = yield* readFile(ctx, file);
  // JSON parsing errors can contain fragments of a private document.
  return yield* Effect.try({
    try: () => parseJsonText(decodeUtf8(bytes)),
    catch: () => invalid("Invalid JSON in " + file),
  });
});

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
const readPaths = Effect.fnUntraced(function* (ctx: SettingsContext) {
  const inherited = new Map<string, string>();
  let external = false;
  type Paths = { base?: string; paths?: Record<string, unknown>; origin?: string };
  const settings = Effect.fnUntraced(function* (
    file: string,
    chain: string[],
  ): Effect.fn.Return<Paths, RegistryError> {
    if (chain.includes(file)) return yield* invalid("Circular compiler configuration: " + file);
    if (chain.length >= 16) return yield* invalid("Too many inherited compiler configurations.");
    const bytes = chain.length
      ? yield* ctx.fs
          .readConfig(path.join(ctx.cwd, file))
          .pipe(
            Effect.mapError(() =>
              invalid(
                "Cannot read inherited configuration " + file + ". Check the file and avoid links.",
              ),
            ),
          )
      : yield* readFile(ctx, file);
    if (chain.length) inherited.set(file, computeHash(bytes));
    const { base, paths, dir, parent } = yield* checked(() => {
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
      return { base, paths, dir, parent: config.extends };
    });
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
    const previous = yield* settings(name, [...chain, file]);
    return {
      base: base ?? previous.base,
      paths: paths ?? previous.paths,
      origin: paths ? dir : previous.origin,
    };
  });
  for (const file of ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"]) {
    if (!ctx.fs.existsSync(path.join(ctx.cwd, file))) continue;
    const { base, paths, origin } = yield* settings(file, []);
    if (paths)
      return {
        base: base ?? origin ?? ".",
        paths,
        ...(inherited.size && { inheritedHash: computeHash(JSON.stringify([...inherited])) }),
      };
  }
  if (external)
    return yield* invalid(
      "Inherited compiler configuration must stay inside the project. Declare compilerOptions.paths locally.",
    );
  return yield* invalid(
    "Declare compilerOptions.paths for components.json aliases in tsconfig.json or jsconfig.json.",
  );
});

export const projectSettings = Effect.fnUntraced(function* (ctx: SettingsContext) {
  if (!ctx.fs.existsSync(path.join(ctx.cwd, "components.json")))
    return yield* invalid("A shadcn registry name requires components.json in the project root.");
  const config = yield* readDocument(ctx, "components.json");
  return yield* checked(() => parseSettings(ctx, config));
});

function parseSettings(ctx: SettingsContext, config: unknown) {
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

  const readAliases = () => {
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
    return aliases;
  };
  const layout = Effect.fnUntraced(function* () {
    const aliases = yield* checked(readAliases);
    const { base, paths, inheritedHash } = yield* readPaths(ctx);
    return yield* checked(() => {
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
    });
  });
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

export type ShadcnLayout = Effect.Success<ReturnType<ReturnType<typeof parseSettings>["layout"]>>;
