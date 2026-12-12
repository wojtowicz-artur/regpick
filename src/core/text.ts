// Registry files are source text. A lossy decode would silently produce
// different code and record the hash of the corrupted result as clean.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function decodeUtf8(data: string | Uint8Array) {
  if (typeof data === "string") return data;
  try {
    return decoder.decode(data);
  } catch (cause) {
    throw new Error("Expected valid UTF-8 text.", { cause });
  }
}

// Keep a BOM in source files but tolerate it at the start of a JSON document.
export function parseJsonText(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}
