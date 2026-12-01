import type { EnvironmentNodeAttributeValue, EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";

// Every character a reader may take for the end of a line: CR and LF, and the
// Unicode line separator, paragraph separator and next line, which JSON leaves as they are.
const UNICODE_BREAK_CODES = [0x2028, 0x2029, 0x85];
const BACKSLASH = String.fromCharCode(0x5c);
const characters = (codes: readonly number[]): string => codes.map((code) => String.fromCharCode(code)).join("");
const LINE_BREAKS = new RegExp(`[${characters([0x0d, 0x0a, ...UNICODE_BREAK_CODES])}]+`, "g");
const UNICODE_LINE_BREAKS = new RegExp(`[${characters(UNICODE_BREAK_CODES)}]`, "g");

/**
 * Writes one attribute's value for a line. A string is JSON-quoted in `named` and `quoted`; in `value` it is written as is
 * with line breaks turned into one space. A number or boolean is written bare, and a list, map or box as compact JSON, in
 * every format (`quoted` adds no quotes to a value that is not a string). The JSON forms escape every line break, so a
 * value never starts what reads as a new line.
 */
export function formatEnvironmentAttributeValue(value: EnvironmentNodeAttributeValue, format: EnvironmentNodeModelFormat): string {
  if (typeof value === "string") return format === "value" ? value.replace(LINE_BREAKS, " ") : compactJson(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return compactJson(value);
}

function compactJson(value: unknown): string {
  return JSON.stringify(value).replace(UNICODE_LINE_BREAKS, (character) => BACKSLASH + "u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
}
