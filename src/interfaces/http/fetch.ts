import { Effect, Layer } from "effect";
import { NetworkError } from "@/core/errors.js";
import { HttpPort } from "./port.js";

export function createFetchHttpLive(options?: { signal?: AbortSignal }) {
  function request<T>(
    url: string,
    timeoutMs: number,
    kind: "JSON" | "text",
    decode: (response: Response) => Promise<T>,
  ) {
    return Effect.tryPromise({
      try: async (interrupted) => {
        const signals = [interrupted, AbortSignal.timeout(timeoutMs)];
        if (options?.signal) signals.push(options.signal);
        const response = await fetch(url, { signal: AbortSignal.any(signals) });
        if (!response.ok)
          throw new Error(
            `HTTP error! status: ${response.status} when fetching ${kind} from: ${url}`,
          );
        return decode(response);
      },
      catch: (cause) =>
        new NetworkError({ message: `Failed to fetch ${kind} from: ${url}`, cause }),
    });
  }

  return Layer.succeed(HttpPort, {
    getJson: <T>(url: string, timeoutMs = 15000) =>
      request(url, timeoutMs, "JSON", (response) => response.json() as Promise<T>),
    getText: (url, timeoutMs = 15000) =>
      request(url, timeoutMs, "text", (response) => response.text()),
  });
}
