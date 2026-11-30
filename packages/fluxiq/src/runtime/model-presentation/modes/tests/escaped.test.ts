import { describe, expect, it } from "vitest";
import { modelPresentationEscapedPrefix } from "../escaped.ts";

describe("escaped prefix sizing", () => {
  it("measures exactly what JSON.stringify writes and never splits a code point", () => {
    const text = "a\u00e9\u4e2d\ud83d\ude00\"\\n\b\u0001\u001f\u007f\u2028\ud800x\udc00";
    for (let room = 0; room < 60; room += 1) {
      const cut = modelPresentationEscapedPrefix(text, 0, room);
      const slice = text.slice(0, cut.end);
      expect(cut.escapedBytes).toBe(Buffer.byteLength(JSON.stringify(slice)) - 2);
      expect(cut.escapedBytes).toBeLessThanOrEqual(room);
      expect(cut.rawBytes).toBe(Buffer.byteLength(slice));
      expect(slice.endsWith("\ud83d")).toBe(false);
      if (cut.end < text.length) expect(cut.escapedBytes + cut.nextEscapedBytes).toBeGreaterThan(room);
    }
    expect(modelPresentationEscapedPrefix(text, 3, 4)).toMatchObject({ end: 5, escapedBytes: 4, rawBytes: 4 });
  });
});
