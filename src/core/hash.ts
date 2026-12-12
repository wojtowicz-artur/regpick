import crypto from "node:crypto";

export function computeHash(content: string | Uint8Array): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}
