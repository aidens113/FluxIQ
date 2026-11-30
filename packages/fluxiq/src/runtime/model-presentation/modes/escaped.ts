export type ModelPresentationEscapedPrefix = {
  /** End (code units) of the longest code-point-aligned prefix from `from` whose escaped size fits. */
  end: number;
  /** Bytes the prefix takes inside a JSON string literal: `Buffer.byteLength(JSON.stringify(slice)) - 2`. */
  escapedBytes: number;
  /** UTF-8 bytes of the prefix itself. */
  rawBytes: number;
  /** Escaped bytes of the code point at `end`, or 0 at the end of the text. */
  nextEscapedBytes: number;
};

const SHORT_ESCAPES = new Set([0x08, 0x09, 0x0a, 0x0c, 0x0d]);

/** Escaped and raw UTF-8 size of the code point at `index`, and how many code units it spans. */
function measure(text: string, index: number): { units: number; escaped: number; raw: number } {
  const unit = text.charCodeAt(index);
  if (unit === 0x22 || unit === 0x5c) return { units: 1, escaped: 2, raw: 1 };
  if (unit < 0x20) return { units: 1, escaped: SHORT_ESCAPES.has(unit) ? 2 : 6, raw: 1 };
  if (unit < 0x80) return { units: 1, escaped: 1, raw: 1 };
  if (unit < 0x800) return { units: 1, escaped: 2, raw: 2 };
  if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return { units: 2, escaped: 4, raw: 4 };
  }
  if (unit >= 0xd800 && unit <= 0xdfff) return { units: 1, escaped: 6, raw: 3 };
  return { units: 1, escaped: 3, raw: 3 };
}

/** The longest prefix of `text` from `from` that fits `room` bytes once embedded in a JSON string, never splitting a code point. */
export function modelPresentationEscapedPrefix(text: string, from: number, room: number): ModelPresentationEscapedPrefix {
  let end = from;
  let escapedBytes = 0;
  let rawBytes = 0;
  while (end < text.length) {
    const next = measure(text, end);
    if (escapedBytes + next.escaped > room) return { end, escapedBytes, rawBytes, nextEscapedBytes: next.escaped };
    end += next.units;
    escapedBytes += next.escaped;
    rawBytes += next.raw;
  }
  return { end, escapedBytes, rawBytes, nextEscapedBytes: 0 };
}
