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
  const invalid = (where: string, reason: string, line?: number) =>
    new ValidationError({
      message: `Cannot apply cssVars to ${where} in ${path}${line ? ":" + line : ""}. ${reason}`,
    });
  const ambiguous = (selector: Selector, matches: (AtRule | Rule)[]) => {
    const lines = matches
      .slice(0, 3)
      .map((rule) => rule.source?.start?.line)
      .join(", ");
    return invalid(
      selector,
      matches.length
        ? `Found ${matches.length} matching blocks (lines ${lines}${matches.length > 3 ? ", …" : ""}). Keep one unambiguous target.`
        : selector === "@theme"
          ? "Add one top-level @theme, @theme inline or @theme static block to the configured stylesheet."
          : `Add one ${selector} block at the top level or directly inside a top-level @layer base.`,
    );
  };
  const root = parse(text, { from: undefined });
  const edits: Edit[] = [];
  const blocks = new Map<Selector, ReturnType<typeof find>>();
  function themeBlock() {
    const matches: AtRule[] = [];
    root.walkAtRules((rule) => {
      if (rule.name.includes("\\"))
        throw invalid("@theme", "Escaped at-rule names are unsupported.", rule.source?.start?.line);
      if (rule.name.toLowerCase() === "theme") matches.push(rule);
    });
    const [rule] = matches;
    if (matches.length !== 1) throw ambiguous("@theme", matches);
    if (
      rule.parent !== root ||
      rule.name !== "theme" ||
      !rule.nodes ||
      !["", "inline", "static"].includes(rule.params)
    )
      throw invalid(
        "@theme",
        "Use a top-level @theme, @theme inline or @theme static block.",
        rule.source?.start?.line,
      );
    return rule;
  }
  function selectorBlock(selector: Selector) {
    const matches: Rule[] = [];
    root.walkRules((rule) => {
      if (rule.selector.includes("\\"))
        throw invalid(selector, "Escaped selectors are unsupported.", rule.source?.start?.line);
      if (
        rule.selectors.some((part) =>
          selector === ":root" ? part.toLowerCase() === selector : part === selector,
        )
      )
        matches.push(rule);
    });
    const [rule] = matches;
    if (matches.length !== 1) throw ambiguous(selector, matches);
    const parent = rule.parent;
    // Search the entire sheet first. Never choose between layers by cascade order.
    const base =
      parent?.type === "atrule" &&
      parent.parent === root &&
      parent.name === "layer" &&
      parent.params === "base";
    if (rule.selector !== selector || (parent !== root && !base))
      throw invalid(
        selector,
        "Use a standalone selector at the top level or directly inside a top-level @layer base.",
        rule.source?.start?.line,
      );
    return rule;
  }
  function find(selector: Selector) {
    const rule = selector === "@theme" ? themeBlock() : selectorBlock(selector);
    if (!rule.nodes || rule.nodes.some((node) => node.type !== "decl" && node.type !== "comment"))
      throw invalid(
        selector,
        "Keep only declarations and comments in the target block.",
        rule.source?.start?.line,
      );
    const vars = new Map<string, Declaration>();
    for (const node of rule.nodes) {
      if (node.type !== "decl") continue;
      if (node.prop.includes("\\"))
        throw invalid(
          selector,
          "Escaped property names are unsupported.",
          node.source?.start?.line,
        );
      if (!node.prop.startsWith("--")) continue;
      const first = vars.get(node.prop);
      if (first)
        throw invalid(
          selector,
          `Duplicate custom property on lines ${first.source?.start?.line} and ${node.source?.start?.line}. Keep only one declaration per name.`,
        );
      vars.set(node.prop, node);
    }
    const before = rule.first?.raws.before ?? rule.raws.after ?? "";
    const start =
      (rule.first?.source?.start?.offset ?? rule.source!.end!.offset - 1) - before.length;
    if (text[start - 1] !== "{" || !/^\s*$/.test(before))
      throw invalid(
        selector,
        "Check the formatting at the start of the block.",
        rule.source?.start?.line,
      );
    const indent = rule.first
      ? before
      : before.includes("\n")
        ? (before.includes("\r\n") ? "\r\n" : "\n") +
          before.slice(before.lastIndexOf("\n") + 1) +
          "  "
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
      position: node.source?.start,
      value: node.value.trim(),
      important: !!node.important,
      raw: text.slice(start, end),
    };
    const prefix = node?.raws.before ?? "";
    function replace(content: string, offset: number) {
      if (!/^\s*$/.test(prefix))
        throw invalid(selector + " " + name, "Cannot safely edit this declaration.");
      edits.push({ start: offset, end: end!, text: content });
    }
    return {
      local,
      set(content: string) {
        if (node) replace(content, start!);
        else block.insert.text += block.indent + content;
      },
      remove() {
        if (!node) throw invalid(selector + " " + name, "Cannot safely edit this declaration.");
        replace("", start! - prefix.length);
      },
    };
  }
  function render() {
    const parts = [bom];
    let cursor = 0;
    for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
      if (edit.start < cursor) throw invalid("declaration", "Overlapping edits.");
      parts.push(text.slice(cursor, edit.start), edit.text);
      cursor = edit.end;
    }
    return parts.join("") + text.slice(cursor);
  }
  return { lookup, render };
}
