import type { SourcePlugin, FileTransform, ResourceDefinition } from "@/sdk/extensions.js";
import { Effect, Schema as S } from "effect";
import { resourceKind } from "./resourceDeclaration.js";
import { cssTarget } from "./cssVariables.js";
import { jsonTarget } from "./jsonProperties.js";
import type {
  PackageManagerPlugin,
  PathResolverPlugin,
  RegistryAdapter,
  RegpickPlugin,
  TransformPlugin,
} from "@/sdk/index.js";

const stringMap = S.Record(S.String, S.String);
const defaultTargets = {
  "registry:icon": "src/components/ui/icons",
  "registry:component": "src/components/ui",
  "registry:file": "src/components/ui",
};

export const OverwritePolicySchema = S.Literals(["prompt", "overwrite", "skip"]);

function setting<A>(schema: S.Codec<A>, fallback: () => NoInfer<A>, description: string) {
  return schema
    .annotate({ default: fallback(), description })
    .pipe(S.withDecodingDefaultKey(Effect.sync(fallback)));
}

function section<A, I>(schema: S.Codec<A, I>) {
  const decode = S.decodeUnknownSync(schema);
  return schema.pipe(S.withDecodingDefaultTypeKey(Effect.sync(() => decode({}))));
}

const configFields = {
  $schema: S.optionalKey(S.String),
  resolve: section(
    S.Struct({
      targets: setting(
        stringMap,
        () => ({ ...defaultTargets }),
        "Output directories by registry file or item type.",
      ),
      aliases: setting(
        stringMap,
        () => ({}),
        "Import path prefixes to rewrite in downloaded files.",
      ),
    }),
  ),
  registry: section(
    S.Struct({
      sources: setting(stringMap, () => ({}), "Registry URLs and local paths keyed by alias."),
      preferManifestTarget: setting(
        S.Boolean,
        () => true,
        "Prefer a file's target over the configured output directory.",
      ),
    }),
  ),
  install: section(
    S.Struct({
      cssTargets: S.optionalKey(
        S.Array(cssTarget).annotate({
          description:
            "Existing stylesheets where native resource definitions may manage CSS variables. Defaults to no files.",
        }),
      ),
      jsonTargets: S.optionalKey(
        S.Array(jsonTarget).annotate({
          description:
            "Existing JSON data files where registry items may manage individual scalar properties. Defaults to no files.",
        }),
      ),
      packageManager: setting(
        S.NonEmptyString,
        () => "auto",
        "Use auto, npm, pnpm, yarn, bun or a package manager plugin name.",
      ),
      overwritePolicy: setting(
        OverwritePolicySchema,
        () => "prompt" as const,
        "How to handle existing files.",
      ),
      allowOutsideProject: setting(
        S.Boolean,
        () => false,
        "Allow output paths outside the project root.",
      ),
    }),
  ),
};

// The SDK describes each signature. At the module boundary we can check callability.
function method<F extends (...args: never[]) => unknown>() {
  return S.declare((input: unknown): input is F => typeof input === "function", {
    identifier: "Function",
  });
}

const identifier = S.NonEmptyString.check(S.isTrimmed());
const extension = { apiVersion: S.Literal(1), name: identifier, version: identifier };
const scheme = S.String.check(
  S.isPattern(/^[a-z][a-z0-9+.-]+$/),
  S.makeFilter((value) => !["http", "https", "shadcn", "file", "components"].includes(value), {
    message: "This source scheme is reserved.",
  }),
);

export const RegpickPluginSchema: S.Codec<RegpickPlugin> = S.Union([
  S.Struct({
    ...extension,
    type: S.Literal("source"),
    scheme,
    load: method<SourcePlugin["load"]>(),
  }),
  S.Struct({
    ...extension,
    type: S.Literal("file-transform"),
    transform: method<FileTransform["transform"]>(),
  }),
  S.Struct({
    type: S.Literal("resource"),
    apiVersion: S.Literal(2),
    name: resourceKind,
    version: identifier,
    resolve: method<ResourceDefinition["resolve"]>(),
  }),
  S.Struct({
    type: S.Literal("registry-adapter"),
    name: S.String,
    canHandle: method<RegistryAdapter["canHandle"]>(),
    load: method<RegistryAdapter["load"]>(),
    loadFileContent: method<RegistryAdapter["loadFileContent"]>(),
  }),
  S.Struct({
    type: S.Literal("transform"),
    name: S.String,
    transform: method<TransformPlugin["transform"]>(),
  }),
  S.Struct({
    type: S.Literal("package-manager"),
    name: S.String,
    lockfiles: S.mutable(S.Array(S.String)),
    detect: method<PackageManagerPlugin["detect"]>(),
    buildInstallCommands: method<PackageManagerPlugin["buildInstallCommands"]>(),
  }),
  S.Struct({
    type: S.Literal("path-resolver"),
    name: S.String,
    resolve: method<PathResolverPlugin["resolve"]>(),
  }),
]);

function plugins<A>(plugin: S.Codec<A>) {
  return setting(
    S.mutable(S.Array(plugin)),
    () => [],
    "Plugin module names or paths. JS and TS also accept inline plugins.",
  );
}

export const externalTarget = /^(?:\.\.(?:[\\/]|$)|[\\/]|[a-zA-Z]:[\\/])/;

// JSON configuration can only refer to modules, while JS and TS allow inline plugins.
export const JsonConfigSchema = S.Struct({ ...configFields, plugins: plugins(S.NonEmptyString) });
export const configOptions = { onExcessProperty: "error" } as const;
export const RegpickConfigSchema = S.Struct({
  ...configFields,
  plugins: plugins(S.Union([S.NonEmptyString, RegpickPluginSchema])),
}).check(
  S.makeFilter(
    ({ install, resolve }) =>
      install.allowOutsideProject ||
      !Object.values(resolve.targets).some((target) => externalTarget.test(target)),
    {
      message:
        "Target paths outside project are disallowed when install.allowOutsideProject is false",
    },
  ),
);

export type RegpickConfigInput = typeof RegpickConfigSchema.Encoded;
export type RegpickConfig = typeof RegpickConfigSchema.Type;
export type ResolvedRegpickConfig = Omit<RegpickConfig, "plugins"> & { plugins: RegpickPlugin[] };
export const DEFAULT_CONFIG = S.decodeUnknownSync(RegpickConfigSchema)({});
