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
  const values = new Map<string, string>();
  for (const part of policy.split(",")) {
    const [key, ...rest] = part.trim().toLowerCase().split("=");
    const name = key.trim();
    // Conflicting freshness information must never extend the lifetime.
    values.set(name, values.has(name) ? "" : rest.join("=").trim());
  }
  return values;
}

function seconds(value: string) {
  const match = /^(?:"(\d+)"|(\d+))$/.exec(value);
  if (!match) return;
  const milliseconds = Number(match[1] ?? match[2]) * 1000;
  return Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
}

function freshUntil(headers: Headers, maxAge?: string) {
  const now = Date.now();
  const date = Date.parse(headers.get("date") ?? "");
  const age = seconds(headers.get("age") ?? "0");
  if (age === undefined) return 0;
  const start = Math.min(Number.isFinite(date) ? date : now, now - age);
  if (maxAge !== undefined) return start + (seconds(maxAge) ?? 0);
  const expiry = Date.parse(headers.get("expires") ?? "");
  return Number.isFinite(expiry) ? start + expiry - (Number.isFinite(date) ? date : now) : 0;
}

function usableEntry<A>(payload: string | undefined, decodeBody: (text: string) => A) {
  const entry = payload ? Option.getOrUndefined(decode(payload)) : undefined;
  if (!entry || directives(entry.policy).has("no-store")) return;
  try {
    return { ...entry, value: decodeBody(entry.text) };
  } catch {
    // Older entries may have a valid checksum but an invalid JSON body.
    // Retry online without validators so a 304 cannot revive that body.
    return;
  }
}

export async function readCached<A>(
  cache: ProjectCache,
  url: string,
  signal: AbortSignal,
  offline: boolean,
  decodeBody: (text: string) => A,
) {
  const stored = usableEntry(await cache.read("http", url), decodeBody);
  signal.throwIfAborted();
  const rules = directives(stored?.policy ?? "");
  if (stored && !rules.has("no-cache")) {
    if (stored.freshUntil > Date.now()) return stored.value;
    // Stale content is only allowed when the user explicitly requests it
    // and the origin permits reuse without mandatory revalidation.
    if (offline && !rules.has("must-revalidate")) return stored.value;
  }
  if (offline)
    throw new Error("No usable offline copy. Fetch this registry with --cache while online.");

  const headers = new Headers();
  if (stored?.etag) headers.set("if-none-match", stored.etag);
  if (stored?.modified) headers.set("if-modified-since", stored.modified);
  const response = await fetch(url, { headers, signal });
  const etag = response.headers.get("etag");
  const previous = response.status === 304 ? stored : undefined;
  if (
    response.status === 304 &&
    (!previous ||
      response.redirected ||
      (!headers.has("if-none-match") && !headers.has("if-modified-since")) ||
      (etag && previous.etag && etag.replace(/^W\//, "") !== previous.etag.replace(/^W\//, "")))
  ) {
    await cache.forget("http", url);
    throw new Error("HTTP 304 does not match the cached response.");
  }
  const policy = response.headers.get("cache-control") ?? previous?.policy ?? "";
  const control = directives(policy);
  if ((!response.ok && !previous) || response.status === 206) {
    if ([401, 403, 404, 410].includes(response.status) || control.has("no-store"))
      await cache.forget("http", url);
    throw new Error("HTTP " + response.status);
  }
  const text = previous?.text ?? (await response.text());
  signal.throwIfAborted();
  const vary = response.headers.get("vary")?.trim().toLowerCase();
  // Only persist complete responses with a stable representation.
  if (
    control.has("no-store") ||
    (vary && vary !== "accept-encoding") ||
    response.redirected ||
    (!previous && response.status !== 200)
  ) {
    await cache.forget("http", url);
    return previous ? previous.value : decodeBody(text);
  }
  const value = previous ? previous.value : decodeBody(text);
  const next: typeof cachedResponse.Type = {
    text,
    policy,
    etag: etag ?? previous?.etag ?? null,
    modified: response.headers.get("last-modified") ?? previous?.modified ?? null,
    freshUntil: freshUntil(response.headers, control.get("max-age")),
  };
  await cache.write("http", url, JSON.stringify(next));
  return value;
}
