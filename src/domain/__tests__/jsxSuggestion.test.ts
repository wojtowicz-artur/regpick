import { expect, it } from "vitest";
import { suggestJsx } from "../jsxSuggestion.js";

const base =
  'export function Button(props: Props) { return <button type="button" {...props} /> }\n';
const local = base.replace("{...props}", 'className="px-5 py-3" {...props}');
const incoming = base.replace("<button ", '<button data-slot="button" ');
const proposed = '<button data-slot="button" type="button" className="px-5 py-3" {...props} />';

it("suggests a single tag with static additions at distinct anchors regardless of side", () => {
  expect(suggestJsx(base, local, incoming)).toMatchObject({
    decision: "review_only",
    localAttribute: "className",
    upstreamAttribute: "data-slot",
    openingTag: proposed,
  });
  expect(suggestJsx(base, incoming, local)?.openingTag).toBe(proposed);
});

it.each([
  ["missing base", "", local, incoming],
  ["same attribute", base, local, incoming.replace("data-slot", "className")],
  ["same position", base, local, base.replace("{...props}", 'data-slot="button" {...props}')],
  ["expression", base, local.replace('"px-5 py-3"', "{cn(a, b)}"), incoming],
  ["different spread", base, local.replace("{...props}", "{...rest}"), incoming],
  ["after spread", base, base.replace("{...props}", '{...props} className="p-3"'), incoming],
  ["other tag", base, local, incoming.replace("<button ", "<input ")],
  ["other edit", base, local, incoming.replace("function Button", "function Action")],
  ["two tags", base, local, incoming + "const extra = <button />\n"],
  ["invalid syntax", base, local, incoming.slice(0, -5)],
  ["two additions", base, local.replace("className=", 'title="button" className='), incoming],
  ["boolean", base, local, incoming.replace('data-slot="button"', "disabled")],
  ["duplicate", base, local, incoming.replace('data-slot="button"', 'type="submit"')],
  ["deleted attribute", base, local, base.replace('type="button" ', "")],
  ["value changed", base, local, incoming.replace('type="button"', 'type="submit"')],
  ["handler", base, local, incoming.replace("data-slot", "onClick")],
  ["large file", " ".repeat(31000) + base, local, incoming],
  ["trailing whitespace", base, local, incoming + " "],
  ["unsupported key", base, local, incoming.replace("data-slot", "dangerouslySetInnerHTML")],
  ["comment", base, local + "// new code", incoming],
])("leaves %s for manual review", (_, before, ours, theirs) => {
  expect(suggestJsx(before, ours, theirs)).toBeUndefined();
});
