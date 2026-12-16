import { parse } from "@babel/parser";
import type { JSXOpeningElement } from "@babel/types";
import type { JsxSuggestion } from "./models/preview.js";
import { syntaxNodes } from "./moduleSpecifiers.js";

type Attribute = { key: string; start: number; raw: string };
const allowed = new Set(["className", "data-slot", "data-testid", "title"]);

// Deliberately narrow. A single intrinsic button, static attributes and an
// unchanged final props spread. Multiple elements make identity ambiguous.
function opening(source: string) {
  if (typeof source !== "string" || source.length > 30000) return;
  const { program } = parse(source, {
    sourceType: "module",
    plugins: ["typescript", "jsx"],
    attachComment: false,
  });
  let tag: JSXOpeningElement | undefined;
  for (const node of syntaxNodes(program)) {
    if (node.type === "JSXFragment") return;
    if (node.type !== "JSXOpeningElement") continue;
    if (
      tag ||
      !node.selfClosing ||
      node.name.type !== "JSXIdentifier" ||
      node.name.name !== "button"
    )
      return;
    tag = node;
  }
  if (!tag || tag.start == null || tag.end == null || tag.attributes.length < 2) return;
  const attributes: Attribute[] = [];
  const names = new Set<string>();
  for (const [index, attr] of tag.attributes.entries()) {
    if (attr.start == null || attr.end == null) return;
    const raw = source.slice(attr.start, attr.end);
    if (index === tag.attributes.length - 1) {
      if (attr.type !== "JSXSpreadAttribute" || raw !== "{...props}") return;
      attributes.push({ key: "", start: attr.start, raw });
    } else {
      if (
        attr.type !== "JSXAttribute" ||
        attr.name.type !== "JSXIdentifier" ||
        attr.value?.type !== "StringLiteral" ||
        names.has(attr.name.name)
      )
        return;
      names.add(attr.name.name);
      attributes.push({ key: attr.name.name, start: attr.start, raw });
    }
  }
  return { attributes, names, tag: source.slice(tag.start, tag.end) };
}

type Opening = NonNullable<ReturnType<typeof opening>>;

function addition(source: string, original: Opening, edited: string) {
  const next = opening(edited);
  if (!next || next.attributes.length !== original.attributes.length + 1) return;
  const inserted = next.attributes.filter((attr) => attr.key && !original.names.has(attr.key));
  if (inserted.length !== 1 || !allowed.has(inserted[0].key)) return;
  const attribute = inserted[0];
  const anchor = original.attributes[next.attributes.indexOf(attribute)]?.start;
  if (anchor === undefined) return;
  const patch = attribute.raw + " ";
  // Require exact equality everywhere else, including comments, spreads,
  // imports, other props and the body of the component.
  if (source.slice(0, anchor) + patch + source.slice(anchor) !== edited) return;
  return { anchor, patch, key: attribute.key };
}

// Return only an opening tag for the reviewer. The mutation planner has no
// path that can promote this object into a file write.
export function suggestJsx(
  base: string,
  local: string,
  incoming: string,
): JsxSuggestion | undefined {
  try {
    const original = opening(base);
    if (!original) return;
    const left = addition(base, original, local);
    const right = addition(base, original, incoming);
    if (!left || !right || left.key === right.key || left.anchor === right.anchor) return;
    let combined = base;
    for (const { anchor, patch } of [left, right].sort((a, b) => b.anchor - a.anchor))
      combined = combined.slice(0, anchor) + patch + combined.slice(anchor);
    const check = opening(combined);
    if (check?.attributes.length !== original.attributes.length + 2) return;
    return {
      kind: "jsx_attributes",
      decision: "review_only",
      localAttribute: left.key,
      upstreamAttribute: right.key,
      openingTag: check.tag,
      warning:
        "The final {...props} can override either attribute. Review the order and test the button.",
    };
  } catch {
    // An unsupported syntax or failed parse is an ordinary unresolved conflict.
    return;
  }
}
