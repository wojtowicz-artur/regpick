import { describe, expect, it } from "vitest";
import { applyAliases } from "../aliasCore.js";
import { moduleSpecifiers } from "../moduleSpecifiers.js";

const rewrite = (content: string, aliases: Record<string, string>, file = "file.tsx") =>
  applyAliases(content, { resolve: { aliases, targets: {} } }, file);

describe("import aliases", () => {
  it("changes only module literals and preserves quotes, comments, JSX and line endings", () => {
    const source = [
      "\uFEFF// import x from '@/not-code'",
      "const sample = \"import { Button } from '@/button'\";",
      "const article = <p>import '@/label'</p>;",
      "import '@/register';",
      'export { x } from /* source */ "@/util";',
      "const lazy = import( /* lazy */ '@/dialog' );",
      "const value = require('@/shared');",
      "const other = obj.require('@/private');",
      "const remote = import('@/remote/' + name);",
      'type T = import("@/types").T;',
      "",
    ].join("\r\n");
    expect(rewrite(source, { "@/": "./app/" })).toBe(
      source.replace(/@\/(?=register|util|dialog|shared|types)/g, "./app/"),
    );
  });

  it("applies the longest matching prefix once and ignores empty prefixes", () => {
    const source = "import '@/ui/button'; import '@/rest'; import 'other';";
    expect(
      rewrite(source, { "": "no", "@/": "./", "@/ui/": "@/local/", "@/local/": "wrong" }),
    ).toBe("import '@/local/button'; import './rest'; import 'other';");
  });

  it("treats replacement characters, escapes and both quote styles as data", () => {
    const source = String.raw`import '@/x'; import "\x40/y";`;
    const prefix = "dir/'\"\\$&$1\n/";
    const updated = rewrite(source, { "@/": prefix });
    expect(moduleSpecifiers(updated, "file.ts").map((source) => source.value)).toEqual([
      prefix + "x",
      prefix + "y",
    ]);
  });

  it.each(["doc.md", "data.json", "notes.txt", "theme.css"])("leaves %s untouched", (file) => {
    const content = "import { x } from '@/demo';";
    expect(rewrite(content, { "@/": "./" }, file)).toBe(content);
  });
});
