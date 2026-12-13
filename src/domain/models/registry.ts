import type {
  RegistryFileSchema,
  RegistryItemSchema,
  RegistrySourceMeta,
} from "../registryModel.js";

// The SDK accepts optional inputs for fields that the decoder supplies by default.
export type RegistryFile = typeof RegistryFileSchema.Encoded;
export type RegistryItem = Omit<typeof RegistryItemSchema.Encoded, "files" | "name" | "type"> &
  Pick<typeof RegistryItemSchema.Type, "type"> & {
    name: string;
    files: RegistryFile[];
    sourceMeta: Partial<RegistrySourceMeta> & Record<string, unknown>;
  };

export type Registry = { items: RegistryItem[]; source: string; roots?: string[] };
