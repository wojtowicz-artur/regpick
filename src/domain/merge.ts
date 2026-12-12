import { diffArrays } from "diff";

export type MergeIssue =
  | "untracked"
  | "deleted"
  | "missing_base"
  | "unsupported"
  | "too_large"
  | "overlap";

type Edit = { start: number; end: number; replacement: string[] };

// Express both sets of edits in the original file's line coordinates. A run
// of deletions and insertions without an unchanged line is one replacement.
function edits(base: string[], other: string[]) {
  const parts = diffArrays(base, other, { timeout: 500, maxEditLength: 2048 });
  if (!parts) return;
  const result: Edit[] = [];
  let offset = 0;
  let edit: Edit | undefined;
  for (const part of parts) {
    if (!part.added && !part.removed) {
      edit = undefined;
      offset += part.count;
      continue;
    }
    if (!edit) {
      edit = { start: offset, end: offset, replacement: [] };
      result.push(edit);
    }
    if (part.removed) {
      offset += part.count;
      edit.end = offset;
    } else edit.replacement.push(...part.value);
  }
  return result;
}

const lines = (text: string) => (text ? text.split(/(?<=\n)/) : []);

export function mergeText(
  base: string,
  local: string,
  incoming: string,
): { content: string } | { issue: MergeIssue } {
  const texts = [base, local, incoming];
  if (texts.some((text) => Buffer.byteLength(text) > 1024 * 1024)) return { issue: "too_large" };
  if (texts.some((text) => text.includes("\0") || text.includes("\ufffd")))
    return { issue: "unsupported" };
  const [original, customized, updated] = texts.map(lines);
  if (Math.max(original.length, customized.length, updated.length) > 20_000)
    return { issue: "too_large" };
  const left = edits(original, customized);
  const right = edits(original, updated);
  if (!left || !right) return { issue: "too_large" };
  const changes = [...left, ...right].sort((a, b) => a.start - b.start || a.end - b.end);
  const output: string[] = [];
  let previous: Edit | undefined;
  for (const edit of changes) {
    if (previous && edit.start <= previous.end) {
      if (
        edit.start === previous.start &&
        edit.end === previous.end &&
        edit.replacement.join("") === previous.replacement.join("")
      )
        continue;
      // Adjacent one-for-one replacements address distinct lines. When
      // either edit changes the line count, require an unchanged anchor.
      if (
        edit.start < previous.end ||
        edit.end - edit.start !== edit.replacement.length ||
        previous.end - previous.start !== previous.replacement.length
      )
        return { issue: "overlap" };
    }
    output.push(...original.slice(previous?.end ?? 0, edit.start), ...edit.replacement);
    previous = edit;
  }
  output.push(...original.slice(previous?.end ?? 0));
  return { content: output.join("") };
}
