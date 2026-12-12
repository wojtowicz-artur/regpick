import { Schema as S } from "effect";
import type {
  PackageManagerPlugin,
  PathResolverPlugin,
  RegistryAdapter,
  RegpickPlugin,
  TransformPlugin,
} from "@/sdk/index.js";

const stringMap = S.Record({ key: S.String, value: S.String });
const defaultTargets = {
  "registry:icon": "src/components/ui/icons",
  "registry:component": "src/components/ui",
  "registry:file": "src/components/ui",
};

export const OverwritePolicySchema = S.Literal("prompt", "overwrite", "skip");

function setting<A, I>(schema: S.Schema<A, I>, fallback: () => NoInfer<A>, description: string) {
  return S.optionalWith(schema, { exact: true, default: fallback }).annotations({
    default: fallback(),
    description,
  });
}

function section<A, I>(schema: S.Schema<A, I>) {
  const decode = S.decodeUnknownSync(schema);
  return S.optionalWith(schema, { exact: true, default: () => decode({}) });
}

const configFields = {
  $schema: S.optionalWith(S.String, { exact: true }),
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

const coreConfig = S.Struct(configFields);
export type ResolvedRegpickConfig = S.Schema.Type<typeof coreConfig> & {
  plugins: RegpickPlugin[];
};

// The SDK describes each signature. At the module boundary we can check callability.
function method<F extends (...args: never[]) => unknown>() {
  return S.declare((input: unknown): input is F => typeof input === "function", {
    identifier: "Function",
  });
}

export const RegpickPluginSchema: S.Schema<RegpickPlugin> = S.Union(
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
);

// Only module references can be represented in a JSON document.
const plugin = S.Union(S.NonEmptyString, RegpickPluginSchema).annotations({
  jsonSchema: { type: "string", minLength: 1 },
});

export const externalTarget = /^(?:\.\.(?:[\\/]|$)|[\\/]|[a-zA-Z]:[\\/])/;

export const RegpickConfigSchema = S.Struct({
  ...configFields,
  plugins: setting(
    S.mutable(S.Array(plugin)),
    () => [],
    "Plugin module names or paths. JS and TS also accept inline plugins.",
  ),
}).pipe(
  S.filter(
    ({ install, resolve }) =>
      install.allowOutsideProject ||
      !Object.values(resolve.targets).some((target) => externalTarget.test(target)),
    {
      message: () =>
        "Target paths outside project are disallowed when install.allowOutsideProject is false",
    },
  ),
  S.annotations({ title: "regpick config", parseOptions: { onExcessProperty: "error" } }),
);

export type RegpickConfigInput = S.Schema.Encoded<typeof RegpickConfigSchema>;
export type RegpickConfig = S.Schema.Type<typeof RegpickConfigSchema>;
export const DEFAULT_CONFIG = S.decodeUnknownSync(RegpickConfigSchema)({});

export function defineConfig<T extends RegpickConfigInput>(config: T): T {
  return config;
}
