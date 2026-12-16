import { Effect } from "effect";
import { expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { decodeState } from "../../stateFile.js";
import { LockfileSchema } from "../schema.js";
import { lockfileBytes, LockfilePort, readProjectState } from "../port.js";
import { LockfileService } from "../service.js";

it.each([3, 4, 5])(
  "keeps v%i outside planning and preserves extension fields and missing evidence",
  async (lockfileVersion) => {
    const component = {
      installedAt: "today",
      source: "./registry",
      name: "button",
      files: [{ path: "a.ts", custom: { v: 1 } }],
      custom: true,
      dependencies: [],
      ...(lockfileVersion >= 4 && {
        cssVariables: [
          {
            path: "style.css",
            selector: ":root",
            name: "--color",
            value: "red",
            managed: true,
            custom: 1,
          },
        ],
      }),
      ...(lockfileVersion === 5 && {
        jsonProperties: [
          {
            path: "data.json",
            pointer: "/enabled",
            value: false,
            managed: false,
            custom: "preserve",
          },
        ],
      }),
    };
    const state = { components: { alias: component }, custom: { schema: "foreign" } };
    const bytes = Buffer.from(JSON.stringify({ ...state, lockfileVersion }) + "\n");
    const hash = computeHash(bytes);
    const snapshot = await Effect.runPromise(
      readProjectState("/project").pipe(
        Effect.provideService(LockfilePort, {
          ...LockfileService,
          read: () => Effect.succeed({ value: decodeState(LockfileSchema, bytes), hash }),
        }),
      ),
    );
    expect(snapshot.hash).toBe(hash);
    expect(snapshot.value).toStrictEqual(state);
    expect(snapshot.bySource("./registry").get("button")?.key).toBe("alias");
    const encoded = await Effect.runPromise(lockfileBytes(snapshot.value));
    expect(JSON.parse(encoded.toString())).toStrictEqual({ ...state, lockfileVersion: 5 });
  },
);
