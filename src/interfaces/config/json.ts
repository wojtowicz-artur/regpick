import { parseTree, type Node } from "jsonc-parser";

function uniqueKeys(node: Node) {
  const keys = new Set<string>();
  for (const child of node.children ?? []) {
    if (child.type === "property") {
      const key = child.children![0].value;
      if (keys.has(key) || key === "__proto__") throw new Error();
      keys.add(key);
    }
    uniqueKeys(child);
  }
}

// JSON.parse enforces strict syntax but silently keeps the last repeated key.
// Inspect decoded names before the editor or configuration merger uses them.
export function configJson(text: string) {
  const value: unknown = JSON.parse(text);
  const root = parseTree(text)!;
  uniqueKeys(root);
  return { value, root };
}

export function packageSettings(text: string): unknown {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "regpick")) return;
  // Other package fields belong to their own tools.
  const entries = parseTree(text)?.children?.filter(
    (node) => node.children?.[0].value === "regpick",
  );
  if (entries?.length !== 1) throw new Error();
  uniqueKeys(entries[0].children![1]);
  return (value as Record<string, unknown>).regpick;
}
