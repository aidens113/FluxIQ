import type { EnvironmentNodeAttributeValue, EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";

const BACKSLASH = String.fromCharCode(0x5c);
const characters = (codes: readonly number[]): string => codes.map((code) => String.fromCharCode(code)).join("");
const range = (first: number, last: number): string => `${characters([first])}-${characters([last])}`;
// What JSON leaves bare although a reader may act on it: DEL, the C1 controls (next line is one) and the Unicode line and paragraph separators.
const UNESCAPED_BY_JSON = new RegExp(`[${range(0x7f, 0x9f)}${characters([0x2028, 0x2029])}]`, "g");
// A plain word: letters, marks, digits and the signs an address or a code is written with (a colon only inside it), and
// nothing a line is built with (a space, a quote, a bracket, `=`, `,` or the dot before a node's actions) or that is not seen.
const PLAIN_WORD = /^(?!.*\p{Default_Ignorable_Code_Point})[\p{L}\p{N}_/#.](?:[\p{L}\p{M}\p{N}_/#.?&%+~@-]|:(?=[\p{L}\p{N}/]))*$/u;

/**
 * Writes one attribute's value for a line. A string is JSON-quoted in `named` and `quoted`, and in `value` too unless it is
 * one plain word, so what a client wrote never reads as the rest of a line: another name and value, a node's actions, an id
 * or a sentence of Core's. A number or boolean is written bare, and a list, map or box as compact JSON, in every format
 * (`quoted` adds no quotes to a value that is not a string). Every format keeps every control character out of the line, so
 * a value never starts what reads as a new line or acts as a terminal or text control.
 */
export function formatEnvironmentAttributeValue(value: EnvironmentNodeAttributeValue, format: EnvironmentNodeModelFormat): string {
  if (typeof value === "string") return format === "value" && PLAIN_WORD.test(value) ? value : compactJson(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return compactJson(value);
}

function compactJson(value: unknown): string {
  return JSON.stringify(value).replace(UNESCAPED_BY_JSON, (character) => BACKSLASH + "u" + character.charCodeAt(0).toString(16).padStart(4, "0"));
}
