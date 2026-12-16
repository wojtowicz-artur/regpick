import ansiRegex from "ansi-regex";

// Node 20 and 22's built-in stripper can also consume visible text between
// a color sequence and a later bell. Use the same parser on all runtimes.
const ansi = ansiRegex();

// Only clean text at the terminal boundary. JSON, file contents and the
// actual values returned by a picker must retain their exact bytes.
export function terminalText(value: string) {
  return value
    .replace(ansi, "")
    .replaceAll("\r\n", "\n")
    .replace(/(?![\n\t])\p{Cc}/gu, "");
}

export function terminalLabel(value: string) {
  return terminalText(value).replace(/[\n\t\u2028\u2029]/g, " ");
}

// Quote control characters in identifiers so a single path cannot look like
// two planned operations. Code patches and machine-readable data stay separate.
export function terminalField(value: string) {
  if (!/[\p{Cc}\u2028\u2029]/u.test(value)) return value;
  return JSON.stringify(value).replace(
    /[\p{Cc}\u2028\u2029]/gu,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

export function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
