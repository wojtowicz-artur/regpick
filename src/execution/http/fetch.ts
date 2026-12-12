import { Effect, Layer } from "effect";
import { NetworkError } from "@/core/errors.js";
import { parseJsonText } from "@/core/text.js";
import { readRegistryBody } from "./body.js";
import type { ProjectCache } from "@/execution/cache.js";
import { readCached } from "./cache.js";
import { HttpPort } from "./port.js";

type Options = { signal?: AbortSignal } & (
  | { cache: ProjectCache; offline?: boolean }
  | { cache?: undefined; offline?: false }
);

export function createFetchHttpLive(options?: Options) {
  function request<T>(
    url: string,
    timeoutMs: number,
    kind: "JSON" | "text",
    decode: (body: string) => T,
  ) {
    return Effect.tryPromise({
      try: async (interrupted) => {
        const signals = [interrupted, AbortSignal.timeout(timeoutMs)];
        if (options?.signal) signals.push(options.signal);
        const signal = AbortSignal.any(signals);
        if (options?.cache)
          return readCached(options.cache, url, signal, !!options.offline, decode);
        const response = await fetch(url, { signal });
        return decode(await readRegistryBody(response));
      },
      catch: (cause) =>
        new NetworkError({
          message: `Failed to fetch ${kind} from: ${url}${cause instanceof Error ? ". " + cause.message : ""}`,
          cause,
        }),
    });
  }

  return Layer.succeed(HttpPort, {
    getJson: <T>(url: string, timeoutMs = 15000) =>
      request(url, timeoutMs, "JSON", (body) => parseJsonText(body) as T),
    getText: (url, timeoutMs = 15000) => request(url, timeoutMs, "text", (body) => body),
  });
}
