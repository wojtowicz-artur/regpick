import { Schema as S } from "effect";
import {
  ArrayManifestSchema,
  ObjectWithItemsManifestSchema,
  SingleItemManifestSchema,
} from "@/domain/registryModel.js";
import type { RawRegistryData } from "@/sdk/RegistryAdapter.js";

const isArray = S.is(ArrayManifestSchema);
const isManifest = S.is(ObjectWithItemsManifestSchema);
const isSingleItem = S.is(SingleItemManifestSchema);

export function parseManifest(content: string | Uint8Array, source: string): RawRegistryData {
  const text = typeof content === "string" ? content : new TextDecoder().decode(content);
  return readManifest(JSON.parse(text), source);
}

export function readManifest(data: unknown, source: string): RawRegistryData {
  if (isArray(data)) return { items: [...data], source };
  if (isManifest(data)) return { items: [...data.items], source };
  if (isSingleItem(data)) return { items: [data], source };
  throw new Error(
    "Unsupported manifest. Expected an array of items, an items array, or a component with files.",
  );
}
