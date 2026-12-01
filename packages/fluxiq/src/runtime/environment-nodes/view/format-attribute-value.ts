import type { EnvironmentNodeAttributeValue, EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";

// Every character a reader may take for the end of a line: CR and LF, and the
// Unicode line separator, paragraph separator and next line, which JSON leaves as they are.
const UNICODE_BREAK_CODES = [0x2028, 0x2029, 0x85];
const BACKSLASH = String.fromCharCode(0x5c);
const characters = (codes: readonly number[]): string => codes.map((code) => String.fromCharCode(code)).join("");
const range = (first: number, last: number): string => `${characters([first])}-${characters([last])}`;
const LINE_BREAKS = new RegExp(`[${characters([0x0d, 0x0a, ...UNICODE_BREAK_CODES])}]+`, "g");
// What JSON leaves bare although a reader may act on it: DEL, the C1 controls and the Unicode line and paragraph separators.
const UNESCAPED_BY_JSON = new RegExp(`[${range(0x7f, 0x9f)}${characters([0x2028, 0x2029])}]`, "g");
// Every control character the `value` format still holds once its line breaks are gone: C0 (tab, vertical tab, form feed, escape and the rest), DEL and C1.
const CONTROLS = new RegExp(`[${range(0x00, 0x1f)}${range(0x7f, 0x9f)}]`, "g");

/**
 * Writes one attribute's value for a line. A string is JSON-quoted in `named` and `quoted`; in `value` it is written as is
 * with line breaks turned into one space and every other control character written as a numeric escape. A number or boolean
 * is written bare, and a list, map or box as compact JSON, in every format (`quoted` adds no quotes to a value that is not
 * a string). Every format keeps every control character out of the line, so a value never starts what reads as a new line
 * or acts as a terminal or text control.
 */
export function formatEnvironmentAttributeValue(value: EnvironmentNodeAttributeValue, format: EnvironmentNodeModelFormat): string {
  if (typeof value === "string") return format === "value" ? escaped(value.replace(LINE_BREAKS, " "), CONTROLS) : compactJson(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return compactJson(value);
}

function compactJson(value: unknown): string {
  return escaped(JSON.stringify(value), UNESCAPED_BY_JSON);
}

function escaped(text: string, pattern: RegExp): string {
  return text.replace(pattern, (character) => BACKSLASH + "u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
}
