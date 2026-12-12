import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { createFetchHttpLive } from "../fetch.js";
import { HttpPort } from "../port.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(["getJson", "getText"] as const)(
  "%s keeps its timeout when the CLI supplies a cancellation signal",
  async (method) => {
    const cli = new AbortController();
    const timeout = new AbortController();
    const createTimeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    vi.stubGlobal("fetch", async (_url: string, { signal }: RequestInit) => {
      timeout.abort(new DOMException("Timeout", "TimeoutError"));
      signal?.throwIfAborted();
      return Response.json({ late: true });
    });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const http = yield* HttpPort;
        return yield* http[method]("https://registry.test/item.json", 50);
      }).pipe(Effect.provide(createFetchHttpLive({ signal: cli.signal })), Effect.result),
    );
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "NetworkError", cause: { name: "TimeoutError" } },
    });
    expect(createTimeout).toHaveBeenCalledWith(50);
    expect(cli.signal.aborted).toBe(false);
  },
);

it("forwards CLI cancellation before the request timeout", async () => {
  const cli = new AbortController();
  vi.stubGlobal("fetch", async (_url: string, { signal }: RequestInit) => {
    cli.abort();
    signal?.throwIfAborted();
    return new Response("late");
  });
  const result = await Effect.runPromise(
    Effect.flatMap(HttpPort, (http) => http.getText("https://registry.test/")).pipe(
      Effect.provide(createFetchHttpLive({ signal: cli.signal })),
      Effect.result,
    ),
  );
  expect(result).toMatchObject({
    _tag: "Failure",
    failure: { _tag: "NetworkError", cause: { name: "AbortError" } },
  });
});
