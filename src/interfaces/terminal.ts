import { stripVTControlCharacters } from "node:util";

// Only clean text at the terminal boundary. JSON, file contents and the
// actual values returned by a picker must retain their exact bytes.
export function terminalText(value: string) {
  return stripVTControlCharacters(value)
    .replaceAll("\r\n", "\n")
    .replace(/(?![\n\t])\p{Cc}/gu, "");
}

export function terminalLabel(value: string) {
  return terminalText(value).replace(/[\n\t\u2028\u2029]/g, " ");
}

export function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
