import { parse, type AtRule, type Declaration, type Rule } from "postcss";
import { ValidationError } from "@/core/errors.js";
import type { CssVariable } from "@/domain/models/state.js";
import type { LocalDeclaration } from "@/engine/css.js";

type Edit = { start: number; end: number; text: string };
type Selector = CssVariable["selector"];

// PostCSS provides the exact source spans. Only splice those spans so a BOM,
// comments, trailing semicolons and line endings elsewhere survive unchanged.
export function stylesheet(path: string, input: string) {
  const bom = input.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = input.slice(bom.length);
  const invalid = (where: string) =>
    new ValidationError({
      message: "Expected an unambiguous top-level " + where + " for cssVars in " + path + ".",
    });
  const root = parse(text, { from: undefined });
  const edits: Edit[] = [];
  const blocks = new Map<Selector, ReturnType<typeof find>>();
  function themeBlock() {
    const matches: AtRule[] = [];
    root.walkAtRules((rule) => {
      if (rule.name.includes("\\")) throw invalid("@theme");
      if (rule.name.toLowerCase() === "theme") matches.push(rule);
    });
    const [rule] = matches;
    if (
      matches.length !== 1 ||
      rule.name !== "theme" ||
      !rule.nodes ||
      (rule.params !== "" && rule.params !== "inline")
    )
      throw invalid("@theme");
    return rule;
  }
  function selectorBlock(selector: Selector) {
    const matches: Rule[] = [];
    root.walkRules((rule) => {
      if (rule.selector.includes("\\")) throw invalid(selector);
      if (
        rule.selectors.some((part) =>
          selector === ":root" ? part.toLowerCase() === selector : part === selector,
        )
      )
        matches.push(rule);
    });
    const [rule] = matches;
    if (matches.length !== 1 || rule.selector !== selector) throw invalid(selector);
    return rule;
  }
  function find(selector: Selector) {
    const rule = selector === "@theme" ? themeBlock() : selectorBlock(selector);
    if (
      rule.parent !== root ||
      !rule.nodes ||
      rule.nodes.some((node) => node.type !== "decl" && node.type !== "comment")
    )
      throw invalid(selector);
    const vars = new Map<string, Declaration>();
    for (const node of rule.nodes) {
      if (node.type !== "decl") continue;
      if (node.prop.includes("\\")) throw invalid(selector);
      if (!node.prop.startsWith("--")) continue;
      if (vars.has(node.prop)) throw invalid(selector + " " + node.prop);
      vars.set(node.prop, node);
    }
    const before = rule.first?.raws.before ?? rule.raws.after ?? "";
    const start =
      (rule.first?.source?.start?.offset ?? rule.source!.end!.offset - 1) - before.length;
    if (text[start - 1] !== "{" || !/^\s*$/.test(before)) throw invalid(selector);
    const indent = rule.first
      ? before
      : before.includes("\n")
        ? text.includes("\r\n")
          ? "\r\n  "
          : "\n  "
        : " ";
    const insert: Edit = { start, end: start, text: "" };
    edits.push(insert);
    return { vars, insert, indent };
  }
  function lookup(selector: Selector, name: string) {
    const block = blocks.get(selector) ?? find(selector);
    blocks.set(selector, block);
    const node = block.vars.get(name);
    const start = node?.source?.start?.offset;
    const end = node?.source?.end?.offset;
    const local: LocalDeclaration | undefined = node && {
      value: node.value.trim(),
      important: !!node.important,
      raw: text.slice(start, end),
    };
    const prefix = node?.raws.before ?? "";
    function replace(content: string, offset: number) {
      if (!/^\s*$/.test(prefix)) throw invalid(selector + " " + name);
      edits.push({ start: offset, end: end!, text: content });
    }
    return {
      local,
      set(content: string) {
        if (node) replace(content, start!);
        else block.insert.text += block.indent + content;
      },
      remove() {
        if (!node) throw invalid(selector + " " + name);
        replace("", start! - prefix.length);
      },
    };
  }
  function render() {
    const parts = [bom];
    let cursor = 0;
    for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
      if (edit.start < cursor) throw invalid("declaration");
      parts.push(text.slice(cursor, edit.start), edit.text);
      cursor = edit.end;
    }
    return parts.join("") + text.slice(cursor);
  }
  return { lookup, render };
}
