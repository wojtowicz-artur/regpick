import assert from "node:assert/strict";
import {
  defineSource,
  defineTransform,
  testSource,
  testTransform,
  testResource,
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
console.log("Verified source, transform and resource plugin contracts.");
