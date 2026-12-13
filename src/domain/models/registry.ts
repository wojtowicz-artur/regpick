import type {
  RegistryFileSchema,
  RegistryItemSchema,
  RegistrySourceMeta,
} from "../registryModel.js";
import type { CssVariable } from "./state.js";
import type { ExternalDependency, PluginUse } from "./results.js";
import type { shadcnVariants } from "../namespaces.js";

// The SDK accepts optional inputs for fields that the decoder supplies by default.
export type RegistryFile = typeof RegistryFileSchema.Encoded & {
  [shadcnVariants]?: {
    resolveAlias?: (value: string) => string | undefined;
    builtIn: boolean;
    legacy?: string;
    directive?: string;
  };
};
export type RegistryItem = Omit<
  typeof RegistryItemSchema.Encoded,
  "files" | "name" | "type" | "resources"
> &
  Pick<typeof RegistryItemSchema.Type, "type"> & {
    name: string;
    files: RegistryFile[];
    resourceOrigins?: readonly Extract<PluginUse, { type: "resource" }>[];
    cssVariables?: readonly Omit<CssVariable, "managed">[];
    sourceMeta: Partial<RegistrySourceMeta> & Record<string, unknown>;
  };

export type Registry = {
  items: RegistryItem[];
  source: string;
  roots?: string[];
  externalDependencies?: ExternalDependency[];
};
