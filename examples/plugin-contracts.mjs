import assert from "node:assert/strict";
import {
  defineSource,
  defineTransform,
  testSource,
  testTransform,
  testResource,
  testResources,
} from "regpick/plugin";
import radius from "./resource-plugin/radius.mjs";

const source = defineSource({
  name: "catalog",
  scheme: "acme",
  version: "1",
  load: (locator, context) => context.getText(locator),
});
const locator = "acme://catalog";
const responses = { [locator]: JSON.stringify([{ name: "button", files: [] }]) };
assert.deepEqual(await testSource(source, { locator, responses }), ["button"]);

const banner = defineTransform({
  name: "banner",
  version: "1",
  transform: ({ path, content }) => (path.endsWith(".ts") ? "// Team UI\n" + content : null),
});
const input = { component: "button", path: "button.ts", content: "export {}" };
assert.equal(await testTransform(banner, input), "// Team UI\nexport {}");
assert.equal(await testTransform(banner, { ...input, path: "theme.css" }), null);

assert.deepEqual(await testResource(radius, { component: "button", value: 8 }), [
  { kind: "json-property", path: "tokens.json", pointer: "/theme/radius", value: 8 },
  { kind: "css-variable", path: "theme.css", selector: ":root", name: "--radius", value: "8px" },
]);
await assert.rejects(testResource(radius, { component: "button", value: -1 }), /integer/);
const fixtures = ["button", "card"].map((component) => ({
  plugin: radius,
  input: { component, value: 8 },
}));
const shared = await testResources(fixtures);
assert.deepEqual(shared[0], shared[1]);
await assert.rejects(
  testResources([fixtures[0], { plugin: radius, input: { component: "card", value: 12 } }]),
  (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors.length, 2);
    assert.match(error.message, /tokens.json/);
    assert.match(error.message, /theme.css/);
    return true;
  },
);
console.log("Verified source, transform and resource plugin contracts.");
