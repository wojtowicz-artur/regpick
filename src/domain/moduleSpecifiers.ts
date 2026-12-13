import { parse, type ParserPlugin } from "@babel/parser";
import type { Node } from "@babel/types";

type Specifier = { value: string; start: number; end: number };

function moduleSource(node: Node) {
  switch (node.type) {
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
    case "ImportExpression":
      return node.source;
    case "TSImportType":
      return node.argument;
    case "TSExternalModuleReference":
      return node.expression;
    case "CallExpression":
      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        node.arguments.length === 1
      )
        return node.arguments[0];
  }
}

function isNode(value: unknown): value is Node {
  return (
    typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
  );
}

export function* syntaxNodes(program: Node) {
  const stack: Node[] = [program];
  while (stack.length) {
    const node = stack.pop()!;
    yield node;
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const entry of child) if (isNode(entry)) stack.push(entry);
      } else if (isNode(child)) stack.push(child);
    }
  }
}

// Collect ranges in the original text so aliasing never has to print or
// reformat a component. Walk the parsed tree without loading a code generator.
export function moduleSpecifiers(content: string, file: string): Specifier[] {
  const plugins: ParserPlugin[] = [
    ["typescript", { dts: /\.d\.[cm]?ts$/i.test(file) }],
    "decorators-legacy",
    "deprecatedImportAssert",
  ];
  // .ts can contain angle-bracket assertions that are ambiguous in TSX.
  if (!/\.[cm]?ts$/i.test(file)) plugins.push("jsx");
  const { program } = parse(content, {
    sourceType: "unambiguous",
    plugins,
    createImportExpressions: true,
    attachComment: false,
    allowReturnOutsideFunction: true,
    errorRecovery: true,
  });

  const sources: Specifier[] = [];
  for (const node of syntaxNodes(program)) {
    const literal = moduleSource(node);
    if (literal?.type === "StringLiteral" && literal.start != null && literal.end != null)
      sources.push({ value: literal.value, start: literal.start, end: literal.end });
  }
  return sources.sort((a, b) => a.start - b.start);
}

function quote(value: string, delimiter: string) {
  const json = JSON.stringify(value);
  return delimiter === "'" ? "'" + json.slice(1, -1).replaceAll("'", "\\'") + "'" : json;
}

export function rewriteSpecifiers(
  content: string,
  file: string,
  rewrite: (value: string) => string,
) {
  let result = "";
  let offset = 0;
  for (const { start, end, value } of moduleSpecifiers(content, file)) {
    const rewritten = rewrite(value);
    if (rewritten === value) continue;
    result += content.slice(offset, start) + quote(rewritten, content[start]);
    offset = end;
  }
  return result + content.slice(offset);
}
