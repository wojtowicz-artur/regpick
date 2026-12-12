import { expect, it } from "vitest";
import { mergeText } from "../merge.js";

it.each([
  ["a\nb\nc", "one\nb\nc", "a\nb\ntwo", "one\nb\ntwo"],
  ["a\nb\n", "a\nB\n", "A\nb\n", "A\nB\n"],
  ["a\nb\nc", "b\nc", "a\nb\n", "b\n"],
  ["one\ntwo\n", "header\none\ntwo\n", "one\ntwo\nfooter", "header\none\ntwo\nfooter"],
  ["a\nb\nc\n", "A\nb\nC\n", "A\nb\nc\n", "A\nb\nC\n"],
  ["a\nb\nc\n", "new\na\nb\nC\n", "new\na\nB\nc\n", "new\na\nB\nC\n"],
  ["a\na\na\n", "X\na\na\n", "a\nY\na\n", "X\nY\na\n"],
  ["a\na\na\nb\nc\n", "a\na\nb\nc\n", "a\na\na\nb\nY\n", "a\na\nb\nY\n"],
  ["\ufeff👋\r\nb\r\nc", "\ufeffŻ\r\nb\r\nc", "\ufeff👋\r\nb\r\nC\r\n", "\ufeffŻ\r\nb\r\nC\r\n"],
  ["", "new", "", "new"],
  ["text", "", "", ""],
])(
  "combines independent edits and keeps shared edits once (#%#)",
  (base, local, incoming, content) => {
    expect(mergeText(base, local, incoming)).toEqual({ content });
    expect(mergeText(base, incoming, local)).toEqual({ content });
  },
);

it.each([
  ["a", "local", "remote"],
  ["a\nb", "local\nb", "a\nlocal\nb"],
  ["a\nb", "b", "changed\nb"],
  ["a\nb\nc", "a\nB\nc", "x\nc"],
  ["start\nend", "start\none\nend", "start\ntwo\nend"],
  ["", "local", "remote"],
  ["a\nb\nc\n", "a\nc\n", "a\nb\n"],
  ["a\na\na\n", "a\na\n", "b\na\na\n"],
  ["c\nb\na\na\nb\nc\n", "c\nb\na\nb\nb\nc\n", "c\nb\nc\na\na\nb\n"],
])("leaves overlapping or ambiguous edits unresolved (#%#)", (base, local, incoming) => {
  expect(mergeText(base, local, incoming)).toEqual({ issue: "overlap" });
  expect(mergeText(base, incoming, local)).toEqual({ issue: "overlap" });
});

it("respects file, line and edit limits before writing anything", () => {
  expect(mergeText("a", "Ż".repeat(524289), "b")).toEqual({ issue: "too_large" });
  expect(mergeText("\n".repeat(20001), "a", "b")).toEqual({ issue: "too_large" });
  expect(mergeText("a", "x\n".repeat(2049), "b")).toEqual({ issue: "too_large" });
  expect(mergeText("a", "binary\0", "b")).toEqual({ issue: "unsupported" });
  expect(mergeText("a", "b", "\ufffd")).toEqual({ issue: "unsupported" });
});

it("keeps the original line numbers for replacements among repeated lines", () => {
  for (let mask = 0; mask < 32; mask++) {
    const base: string[] = Array.from({ length: 5 }, (_, i) => (mask & (1 << i) ? "}\n" : "\n"));
    for (let i = 0; i < base.length; i++) {
      for (let j = 0; j < base.length; j++) {
        const left = base.with(i, "local\n");
        const right = base.with(j, "registry\n");
        const result = mergeText(base.join(""), left.join(""), right.join(""));
        expect(result).toEqual(
          i === j ? { issue: "overlap" } : { content: left.with(j, "registry\n").join("") },
        );
      }
    }
  }
});

it("preserves every line for different pairs of changes in a longer source file", () => {
  const base = Array.from({ length: 20 }, (_, i) => "line " + i + "\n");
  for (let i = 0; i < base.length; i++) {
    for (let j = 0; j < base.length; j++) {
      if (i === j) continue;
      const local = base.with(i, "local\n");
      const incoming = base.with(j, "incoming\n");
      expect(mergeText(base.join(""), local.join(""), incoming.join(""))).toEqual({
        content: local.with(j, "incoming\n").join(""),
      });
    }
  }
});
