import { isDeepStrictEqual } from "node:util";
import { Effect, Schema as S } from "effect";
import { validPlugin } from "./domain/configModel.js";
import { normalizeItem } from "./domain/registryModel.js";
import { resourceValue } from "./domain/resourceDeclaration.js";
import { registryMembers } from "./domain/resources.js";
import { runTransform } from "./domain/transform.js";
import { groupMembers, inspectMembers } from "./engine/members.js";
import { loadSource } from "./registry/source.js";
import { decodeResourceClaims } from "./registry/resources.js";
import type {
  ResourceDefinition,
  ResourceClaim,
  ResourceInput,
  ResourceTestCase,
  FileTransform,
  TransformInput,
  SourcePlugin,
  SourceFixture,
} from "./sdk/extensions.js";

const validResourceInput = S.is(S.Struct({ component: S.NonEmptyString, value: resourceValue }));
const validTransformInput = S.is(
  S.Struct({ component: S.NonEmptyString, path: S.NonEmptyString, content: S.String }),
);
const validSourceFixture = S.is(
  S.Struct({ locator: S.String, responses: S.optional(S.Record(S.String, S.String)) }),
);
type Extension = ResourceDefinition | FileTransform | SourcePlugin;

async function repeat<T>(plugin: Extension, type: Extension["type"], run: () => Promise<T>) {
  if (!validPlugin(plugin) || plugin.type !== type)
    throw new Error("Invalid " + type + " plugin definition.");
  // Snapshot before invoking the plugin again. A plugin may reuse a mutable buffer.
  const first = structuredClone(await run());
  if (!isDeepStrictEqual(first, await run()))
    throw new Error("Non-deterministic " + type + " plugin output.");
  return first;
}

export function checkResource(plugin: ResourceDefinition, input: ResourceInput) {
  return repeat(plugin, "resource", async () => {
    if (!validResourceInput(input)) throw new Error("Invalid resource input.");
    const result = await plugin.resolve(Object.freeze({ ...input }));
    const claims = decodeResourceClaims(result);
    const members = registryMembers([
      {
        name: input.component,
        jsonProperties: claims.filter((c) => c.kind === "json-property"),
        cssVariables: claims.filter((c) => c.kind === "css-variable"),
      },
    ]);
    groupMembers(members.properties.values());
    groupMembers(members.variables.values());
    return claims;
  });
}

export function checkTransform(plugin: FileTransform, input: TransformInput) {
  return repeat(plugin, "file-transform", () => {
    if (!validTransformInput(input)) throw new Error("Invalid transform input.");
    return runTransform(plugin, Object.freeze({ ...input }));
  });
}

export async function checkSource(plugin: SourcePlugin, fixture: SourceFixture) {
  if (!validSourceFixture(fixture)) throw new Error("Invalid source fixture.");
  const { locator, responses } = fixture;
  const items = await repeat(plugin, "source", async () => {
    if (!locator.startsWith(plugin.scheme + "://")) throw new Error("Unexpected source scheme.");
    const source = await loadSource(plugin, locator, {
      offline: responses === undefined,
      signal: new AbortController().signal,
      async getText(url) {
        if (!responses || !Object.hasOwn(responses, url) || typeof responses[url] !== "string")
          throw new Error("Missing source fixture.");
        return responses[url];
      },
    });
    const names = new Set<string>();
    return Effect.runPromise(
      Effect.forEach(
        source.items,
        Effect.fnUntraced(function* (raw: unknown) {
          const item = yield* normalizeItem(raw, {
            type: "source:" + plugin.name,
            originalSource: locator,
          });
          if (
            !item.name.trim() ||
            item.sourceMeta.missingName ||
            item.sourceMeta.unsupported?.length
          )
            return yield* Effect.fail(new Error("Invalid or unsupported source item."));
          if (names.has(item.name)) return yield* Effect.fail(new Error("Duplicate source item."));
          names.add(item.name);
          return item;
        }),
      ),
    );
  });
  return items.map((item) => item.name);
}

export async function checkResources(cases: readonly ResourceTestCase[]) {
  if (!Array.isArray(cases) || !cases.length)
    throw new Error("Expected at least one resource case.");
  const results: (readonly ResourceClaim[])[] = [];
  const errors: Error[] = [];
  const items = [];
  for (const [index, entry] of cases.entries()) {
    const { plugin, input } = entry ?? {};
    try {
      const claims = await checkResource(plugin, input);
      results.push(claims);
      items.push({
        name: input.component,
        jsonProperties: claims.filter((c) => c.kind === "json-property"),
        cssVariables: claims.filter((c) => c.kind === "css-variable"),
      });
    } catch (cause) {
      errors.push(
        new Error(`cases[${index}] ${input?.component ?? "?"} (${plugin?.name ?? "?"}) failed.`, {
          cause,
        }),
      );
    }
  }
  const members = registryMembers(items);
  const report = (message: string) => errors.push(new Error(message));
  inspectMembers(members.properties.values(), report);
  inspectMembers(members.variables.values(), report);
  if (errors.length)
    throw new AggregateError(errors, errors.map((error) => error.message).join("\n"));
  return results;
}
