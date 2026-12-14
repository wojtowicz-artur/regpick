import { expect, it, vi } from "vitest";
import {
  defineResource,
  defineSource,
  defineTransform,
  testSource,
  testResource,
  testResources,
  testTransform,
  type ResourceClaim,
} from "@/plugin.js";

const input = { component: "card", value: 8 };
const property = {
  kind: "json-property",
  path: "tokens.json",
  pointer: "/radius",
  value: 8,
} as const;
const variable = {
  kind: "css-variable",
  path: "theme.css",
  selector: "@theme",
  name: "--radius-card",
  value: "8px",
} as const;
const definition = (claims: readonly ResourceClaim[]) =>
  defineResource({
    name: "acme:radius",
    version: "1",
    async resolve() {
      return claims;
    },
  });

it("checks valid CSS and JSON claims without a project and snapshots returned data", async () => {
  const claims = [property, variable];
  const result = await testResource(definition(claims), input);
  expect(result).toEqual(claims);
  expect(result[0]).not.toBe(property);
});

it.each([
  { claims: [] },
  { claims: [property, property] },
  { claims: [variable, variable] },
  { claims: [property, { ...property, pointer: "/radius/unit" }] },
  { claims: [{ ...property, path: "package.json" }] },
  { claims: [{ ...variable, value: "url(secret)" }] },
  { claims: [{ ...variable, extra: true }] },
])("rejects invalid claims $claims", async ({ claims }) => {
  await expect(testResource(definition(claims), input)).rejects.toThrow();
});

it("detects nondeterminism even when the resolver reuses one object", async () => {
  const claim = { ...property, value: 0 };
  await expect(
    testResource(
      defineResource({
        name: "acme:test",
        version: "1",
        resolve() {
          claim.value++;
          return [claim];
        },
      }),
      input,
    ),
  ).rejects.toThrow("Non-deterministic");
});

const file = { component: "card", path: "card.ts", content: "abc" };
it("checks plugin metadata before invoking the transform", async () => {
  const transform = vi.fn(() => null);
  const plugin = defineTransform({ name: "test", version: " ", transform });
  await expect(testTransform(plugin, file)).rejects.toThrow("Invalid file-transform");
  expect(transform).not.toHaveBeenCalled();
});
it("checks changed files and null transform results", async () => {
  const plugin = defineTransform({
    name: "test",
    version: "1",
    transform: async ({ content }) => content.toUpperCase(),
  });
  expect(await testTransform(plugin, file)).toBe("ABC");
  expect(await testTransform({ ...plugin, transform: () => null }, file)).toBeNull();
  // @ts-expect-error JavaScript plugins can violate the transform contract.
  await expect(testTransform({ ...plugin, transform: () => 0 }, file)).rejects.toThrow(
    "Invalid transform",
  );
  let n = 0;
  await expect(testTransform({ ...plugin, transform: () => String(n++) }, file)).rejects.toThrow(
    "Non-deterministic",
  );
});

const locator = "test://catalog";
const plugin = defineSource({
  scheme: "test",
  name: "catalog",
  version: "1",
  load: async (id, ctx) => ctx.getText(id),
});
const item = { name: "card", files: [{ path: "a.ts", content: "abc" }] };
it("uses fixtures for source HTTP and checks the inline manifest", async () => {
  const responses = { [locator]: JSON.stringify([item]) };
  expect(await testSource(plugin, { locator, responses })).toEqual(["card"]);
  await expect(testSource(plugin, { locator })).rejects.toThrow("failed to load");
  await expect(testSource(plugin, { locator: "other://catalog", responses })).rejects.toThrow(
    "scheme",
  );
  const offline = {
    ...plugin,
    load: async (_id: string, { offline }: { offline: boolean }) =>
      new TextEncoder().encode(JSON.stringify(offline ? [item] : [])),
  };
  expect(await testSource(offline, { locator })).toEqual(["card"]);
});
it.each(
  [
    [item, item],
    [{ name: "card", url: "external" }],
    [{ ...item, files: [{ url: "other", content: "abc" }] }],
    [{ ...item, cssVars: { light: { a: "1" } } }],
    [{ ...item, resources: [{ kind: "invalid", value: 8 }] }],
  ].map((items) => ({ items })),
)("rejects invalid source items $items", async ({ items }) => {
  await expect(
    testSource(plugin, { locator, responses: { [locator]: JSON.stringify(items) } }),
  ).rejects.toThrow();
});
it("compares the source contents even when the item names match", async () => {
  let calls = 0;
  await expect(
    testSource(
      { ...plugin, load: async () => JSON.stringify({ ...item, description: String(calls++) }) },
      { locator },
    ),
  ).rejects.toThrow("Non-deterministic");
});

it("accepts shared claims and preserves fixture order", async () => {
  const plugin = definition([property]);
  await expect(
    testResources([
      { plugin, input },
      { plugin: definition([property, variable]), input: { ...input, component: "button" } },
    ]),
  ).resolves.toEqual([[property], [property, variable]]);
});

it("collects invalid fixtures and independent cross-component conflicts", async () => {
  const result = testResources([
    { plugin: definition([]), input },
    { plugin: definition([property, variable]), input },
    {
      plugin: definition([
        { ...property, value: 9 },
        { ...variable, value: "9px" },
      ]),
      input: { ...input, component: "button" },
    },
  ]);
  await expect(result).rejects.toMatchObject({
    errors: [
      { message: expect.stringContaining("cases[0] card (acme:radius)"), cause: expect.anything() },
      { message: expect.stringContaining("tokens.json /radius (card, button)") },
      { message: expect.stringContaining("theme.css @theme --radius-card (card, button)") },
    ],
  });
});

it("detects overlaps between separate declarations", async () => {
  await expect(
    testResources([
      { plugin: definition([property]), input },
      { plugin: definition([{ ...property, pointer: "/radius/unit" }]), input },
    ]),
  ).rejects.toThrow("Overlapping");
});

it("rejects empty suites", async () => {
  await expect(testResources([])).rejects.toThrow("at least one");
});
