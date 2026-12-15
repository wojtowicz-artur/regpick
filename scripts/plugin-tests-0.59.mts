// Exercise all four helpers through the declarations available in 0.59.0.
import assert from "node:assert/strict";
import { testResource, testResources, testSource, testTransform } from "regpick/plugin";
import config from "./plugins-0.44.mjs";

const [source, transform, plugin] = config.plugins;
assert.deepEqual(await testSource(source, { locator: "studio://ui" }), ["card"]);
assert.equal(
  await testTransform(transform, { component: "card", path: "card.ts", content: "body" }),
  "// card\nbody",
);
const input = { component: "card", value: 8 };
const claims = await testResource(plugin, input);
assert.deepEqual(claims, [
  { kind: "json-property", path: "tokens.json", pointer: "/size", value: 8 },
]);
const other = { plugin, input: { ...input, component: "button" } };
assert.deepEqual(await testResources([{ plugin, input }, other]), [claims, claims]);
await assert.rejects(
  testResources([other, { plugin, input: { ...input, value: 12 } }]),
  AggregateError,
);
