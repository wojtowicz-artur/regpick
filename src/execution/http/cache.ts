import { Option, Schema } from "effect";
import type { ProjectCache } from "../cache.js";

const cachedResponse = Schema.Struct({
  text: Schema.String,
  etag: Schema.NullOr(Schema.String),
  modified: Schema.NullOr(Schema.String),
  policy: Schema.String,
  freshUntil: Schema.Finite,
});
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(cachedResponse));

function directives(policy: string) {
  return new Map(
    policy.split(",").map((part) => {
      const [name, value] = part.trim().toLowerCase().split("=", 2);
      return [name.trim(), value?.trim().replace(/^"|"$/g, "")] as const;
    }),
  );
}

function freshUntil(headers: Headers, maxAge?: string) {
  const now = Date.now();
  const date = Date.parse(headers.get("date") ?? "");
  const age = Number(headers.get("age") ?? 0);
  const start = Math.min(
    Number.isFinite(date) ? date : now,
    now - (Number.isFinite(age) ? Math.max(0, age) * 1000 : 0),
  );
  if (maxAge !== undefined) {
    const seconds = Number(maxAge);
    return Number.isSafeInteger(seconds) && seconds >= 0 ? start + seconds * 1000 : 0;
  }
  const expiry = Date.parse(headers.get("expires") ?? "");
  return Number.isFinite(expiry) ? start + expiry - (Number.isFinite(date) ? date : now) : 0;
}

export async function readCachedText(
  cache: ProjectCache,
  url: string,
  signal: AbortSignal,
  offline: boolean,
) {
  const payload = await cache.read("http", url);
  const stored = payload ? Option.getOrUndefined(decode(payload)) : undefined;
  signal.throwIfAborted();
  const rules = directives(stored?.policy ?? "");
  if (stored && !rules.has("no-cache")) {
    if (stored.freshUntil > Date.now()) return stored.text;
    // Stale content is only allowed when the user explicitly requests it
    // and the origin permits reuse without mandatory revalidation.
    if (offline && !rules.has("must-revalidate")) return stored.text;
  }
  if (offline)
    throw new Error("No usable offline copy. Fetch this registry with --cache while online.");

  const headers = new Headers();
  if (stored?.etag) headers.set("if-none-match", stored.etag);
  if (stored?.modified) headers.set("if-modified-since", stored.modified);
  const response = await fetch(url, { headers, signal });
  const revalidated =
    response.status === 304 &&
    stored !== undefined &&
    (headers.has("if-none-match") || headers.has("if-modified-since"));
  if (!response.ok && !revalidated) {
    if ([401, 403, 404, 410].includes(response.status)) await cache.forget("http", url);
    throw new Error(`HTTP ${response.status}`);
  }
  const previous = revalidated ? stored : undefined;
  const policy = response.headers.get("cache-control") ?? previous?.policy ?? "";
  const control = directives(policy);
  const text = previous?.text ?? (await response.text());
  signal.throwIfAborted();
  const vary = response.headers.get("vary")?.trim().toLowerCase();
  // Only persist complete responses with a stable representation.
  if (
    control.has("no-store") ||
    (vary && vary !== "accept-encoding") ||
    response.redirected ||
    (!revalidated && response.status !== 200)
  ) {
    await cache.forget("http", url);
  } else {
    const next: typeof cachedResponse.Type = {
      text,
      policy,
      etag: response.headers.get("etag") ?? previous?.etag ?? null,
      modified: response.headers.get("last-modified") ?? previous?.modified ?? null,
      freshUntil: freshUntil(response.headers, control.get("max-age")),
    };
    await cache.write("http", url, JSON.stringify(next));
  }
  return text;
}
