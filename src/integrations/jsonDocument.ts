import {
  applyEdits,
  findNodeAtLocation,
  parseTree,
  type Edit,
  type Node,
  type ParseError,
} from "jsonc-parser";
import { ValidationError } from "@/core/errors.js";

const end = (node: Node) => node.offset + node.length;

// All edits refer to one immutable tree. In particular two adjacent deletions
// must share their comma. Never reserialize unrelated values or whitespace.
export function jsonDocument(path: string, input: string) {
  const bom = input.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = input.slice(bom.length);
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  if (errors.length || root?.type !== "object")
    throw new ValidationError({ message: "Expected a strict JSON object in " + path + "." });
  function check(node: Node) {
    const keys = new Set<string>();
    for (const child of node.children ?? []) {
      if (child.type === "property") {
        const name = child.children![0].value;
        if (keys.has(name))
          throw new ValidationError({ message: "Duplicate JSON property in " + path + "." });
        keys.add(name);
      }
      check(child);
    }
  }
  check(root);
  const edits: Edit[] = [];
  const removed = new Set<Node>();
  const additions = new Map<Node, string[]>();
  const parents = new Set<Node>();
  function lookup(pointer: string) {
    const segments = pointer.slice(1).split("/");
    const key = segments.pop()!;
    const parent = findNodeAtLocation(root!, segments);
    const node = parent?.type === "object" ? findNodeAtLocation(parent, [key]) : undefined;
    const local = node && { raw: text.slice(node.offset, end(node)), value: node.value as unknown };
    return {
      local,
      missingParent: parent?.type !== "object",
      remove() {
        if (!node || !parent)
          throw new ValidationError({ message: `Missing JSON property at ${path} ${pointer}.` });
        parents.add(parent);
        removed.add(node.parent!);
      },
      set(raw: string) {
        if (parent?.type !== "object")
          throw new ValidationError({
            message: `Missing parent object for ${path} ${pointer}. Create it before installing.`,
          });
        if (node) {
          edits.push({ offset: node.offset, length: node.length, content: raw });
          return;
        }
        parents.add(parent);
        const entries = additions.get(parent) ?? [];
        entries.push(JSON.stringify(key) + ": " + raw);
        additions.set(parent, entries);
      },
    };
  }
  function render() {
    for (const parent of parents) {
      const fields = parent.children ?? [];
      let previous: Node | undefined;
      let firstRemoved: Node | undefined;
      const start = parent.offset + 1;
      for (const field of fields) {
        if (removed.has(field)) {
          firstRemoved ??= field;
          continue;
        }
        if (firstRemoved) {
          const offset = firstRemoved.offset;
          edits.push({ offset, length: field.offset - offset, content: "" });
          firstRemoved = undefined;
        }
        previous = field;
      }
      // Replace a deleted suffix and append new members in the same edit.
      const offset = previous ? end(previous) : start;
      const limit = firstRemoved ? end(fields.at(-1)!) : offset;
      const leading = text.slice(start, fields[0]?.offset ?? end(parent) - 1);
      const gap = fields.length ? leading : leading.includes("\n") ? leading + "  " : "";
      const added = additions.get(parent) ?? [];
      const content = added.map((entry, i) => (previous || i ? "," : "") + gap + entry).join("");
      if (content || limit > offset) edits.push({ offset, length: limit - offset, content });
    }
    const result = applyEdits(text, edits);
    JSON.parse(result);
    return bom + result;
  }
  return { lookup, render };
}
