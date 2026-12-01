/** One bounded piece of `JSON.stringify(text)`: the string's input units [from, end), never splitting a surrogate pair. */
export type AutomationStudioRecordJsonStringPiece = { text: string; end: number };

const high = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const low = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * Escaping is context-free per code point (a lone surrogate becomes `\uXXXX`),
 * so pieces cut at code-point boundaries concatenate to exactly
 * `JSON.stringify(text)`. The first piece opens the quote and the last closes it.
 * Internal to `json/`: the walker is the public way to encode a value in pieces.
 */
export function automationStudioRecordJsonStringPiece(text: string, from: number, units: number): AutomationStudioRecordJsonStringPiece {
  let end = Math.min(from + units, text.length);
  if (end < text.length && end > from && high(text.charCodeAt(end - 1)) && low(text.charCodeAt(end))) end -= 1;
  if (end === from) end = Math.min(from + 2, text.length);
  const quoted = JSON.stringify(text.slice(from, end));
  return { text: (from === 0 ? "\"" : "") + quoted.slice(1, -1) + (end === text.length ? "\"" : ""), end };
}
