import { expect, it } from "vitest";
import { jsonDocument } from "@/integrations/jsonDocument.js";

it("handles every combination of keeping, replacing and dropping adjacent members with an insertion", () => {
  const keys = ["first", "second", "third", "last"];
  const before = Object.fromEntries(keys.map((key) => [key, "original"]));
  for (let pattern = 0; pattern < 3 ** keys.length; pattern++) {
    const expected: Record<string, unknown> = { ...before };
    const editor = jsonDocument("tokens.json", JSON.stringify(before, null, 2));
    for (const [i, key] of keys.entries()) {
      const action = Math.floor(pattern / 3 ** i) % 3;
      const member = editor.lookup("/" + key);
      if (action === 1) {
        member.write(null);
        delete expected[key];
      } else if (action === 2) {
        member.write("null");
        expected[key] = null;
      }
    }
    editor.lookup("/added").write('"new"');
    expect(JSON.parse(editor.render())).toEqual({ ...expected, added: "new" });
  }
});

it.each(["{}", "{ }", "{\r\n    }", '{\n  "value" : 1e+07\n}'])(
  "round-trips members in %s without rewriting whitespace or numbers",
  (original) => {
    const before = '\uFEFF{\r\n  "outer": ' + original + ',\r\n  "untouched":"\\u0041"\r\n}\r\n';
    const create = jsonDocument("tokens.json", before);
    create.lookup("/outer/a").write("true");
    create.lookup("/outer/b").write("false");
    create.lookup("/extra").write('"hello"');
    const added = create.render();
    expect(added).toContain('"untouched":"\\u0041"');
    const remove = jsonDocument("tokens.json", added);
    for (const pointer of ["/outer/b", "/extra", "/outer/a"]) remove.lookup(pointer).write(null);
    expect(remove.render()).toBe(before);
  },
);
