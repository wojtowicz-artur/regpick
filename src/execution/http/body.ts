import { decodeUtf8 } from "@/core/text.js";

// Only a complete GET supplies a new file. In particular, 204 is not an
// empty source file and 206 is not safe to install as the full contents.
export async function readRegistryBody(response: Response) {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`HTTP ${response.status}`);
  }
  return decodeUtf8(new Uint8Array(await response.arrayBuffer()));
}
