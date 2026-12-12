import { diffArrays } from "diff";
import { isDeepStrictEqual } from "node:util";

export type MergeIssue =
  | "untracked"
  | "deleted"
  | "missing_base"
  | "unsupported"
  | "too_large"
  | "overlap";

type Edit = { start: number; end: number; replacement: string[] };
const maxEdits = 2048;
const timeBudget = 500;

// Express both sets of edits in the original file's line coordinates. A run
// of deletions and insertions without an unchanged line is one replacement.
function edits(base: string[], other: string[], timeout: number) {
  const parts = diffArrays(base, other, { timeout, maxEditLength: maxEdits });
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

function alignments(base: string[], other: string[]) {
  const start = performance.now();
  const forward = edits(base, other, timeBudget);
  if (!forward) return;
  const candidates: Edit[][] = [forward];
  if (base.length === other.length) {
    // When replacements at the original line numbers are a shortest
    // edit script, prefer them. Otherwise two changes in a run of equal
    // lines can look like distinct insertions and one shared deletion.
    const removed = forward.reduce((sum, edit) => sum + edit.end - edit.start, 0);
    const replacements: Edit[] = [];
    for (let i = 0; i < base.length; i++) {
      if (base[i] === other[i]) continue;
      replacements.push({ start: i, end: i + 1, replacement: [other[i]] });
      if (replacements.length * 2 > maxEdits) return;
    }
    if (replacements.length === removed) return [replacements];
    // A shorter diff can imply a move. Require the same result under
    // in-place edits so a shifted match cannot relocate another edit.
    candidates.push(replacements);
  }
  // A repeated line can also leave several plausible positions for an
  // insertion or deletion. Check the alignment from the other end too.
  const remaining = timeBudget - (performance.now() - start);
  if (remaining <= 0) return;
  const reversed = edits(base.toReversed(), other.toReversed(), remaining);
  if (!reversed) return;
  const backward = reversed.reverse().map((edit) => ({
    start: base.length - edit.end,
    end: base.length - edit.start,
    replacement: edit.replacement.reverse(),
  }));
  if (!isDeepStrictEqual(forward, backward)) candidates.push(backward);
  return candidates;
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
  const left = alignments(original, customized);
  const right = alignments(original, updated);
  if (!left || !right) return { issue: "too_large" };
  if (local === incoming) return { content: local };
  let content: string | undefined;
  for (const localEdits of left) {
    for (const registryEdits of right) {
      const merged = applyEdits(original, localEdits, registryEdits);
      if (merged === undefined || (content !== undefined && content !== merged))
        return { issue: "overlap" };
      content = merged;
    }
  }
  return content === undefined ? { issue: "overlap" } : { content };
}

function applyEdits(original: string[], left: Edit[], right: Edit[]) {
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
        return;
    }
    output.push(...original.slice(previous?.end ?? 0, edit.start), ...edit.replacement);
    previous = edit;
  }
  output.push(...original.slice(previous?.end ?? 0));
  return output.join("");
}
