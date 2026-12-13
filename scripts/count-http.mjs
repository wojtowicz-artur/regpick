// Optional development preload for one CLI invocation. Keep only in-memory
// digests of request targets and emit counts separately from the CLI result.
import { createHash } from "node:crypto";
import { subscribe } from "node:diagnostics_channel";

const targets = new Map();
const pending = new WeakMap();
let requests = 0;
let overlapping = 0;

subscribe("undici:request:create", ({ request }) => {
  if (request.method !== "GET") return;
  const key = createHash("sha256")
    .update(request.origin)
    .update("\0")
    .update(request.path)
    .digest("hex");
  const active = targets.get(key) ?? 0;
  requests++;
  if (active) overlapping++;
  targets.set(key, active + 1);
  pending.set(request, key);
});

function finished({ request }) {
  const key = pending.get(request);
  if (!key) return;
  pending.delete(request);
  targets.set(key, targets.get(key) - 1);
}
subscribe("undici:request:trailers", finished);
subscribe("undici:request:error", finished);

process.once("exit", () => {
  console.error(JSON.stringify({ requests, unique: targets.size, overlapping }));
});
