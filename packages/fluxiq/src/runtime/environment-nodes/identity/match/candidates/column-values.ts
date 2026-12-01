import type { PreparedEnvironmentNodeAttribute } from "../../../../target-matching/attribute-comparison/index.ts";

/** The text two values are equal by, for the kinds compared by equality first. */
export function columnKeyOf(value: PreparedEnvironmentNodeAttribute): string | undefined {
  switch (value.compare) {
    case "exact":
    case "loose":
    case "text":
      return value.normalized;
    case "path":
      return value.trimmed;
    default:
      return undefined;
  }
}

/** How many words, segments, items or asked pairs a value holds: the size its overlap is measured against. */
export function columnSizeOf(value: PreparedEnvironmentNodeAttribute): number {
  switch (value.compare) {
    case "text":
      return value.words.size;
    case "path":
      return value.segments.size;
    case "set":
      return value.items.size;
    case "pairs":
      return value.asked.length;
    default:
      return 0;
  }
}

/** The tokens a value is listed under as a candidate (`held`), or searched by as a saved value (`asked`). */
export function columnTokensOf(value: PreparedEnvironmentNodeAttribute, side: "asked" | "held"): Iterable<string> {
  switch (value.compare) {
    case "text":
      return value.words;
    case "path":
      return value.segments;
    case "set":
      return value.items;
    case "pairs":
      return (side === "asked" ? value.asked : [...value.held]).map((entry) => JSON.stringify(entry));
    default:
      return [];
  }
}

/** The set of a text's characters, folded into 31 bits. */
export function columnMaskOf(text: string): number {
  let mask = 0;
  for (let index = 0; index < text.length; index += 1) mask |= 1 << (text.charCodeAt(index) % 31);
  return mask;
}
