import { describe, expect, it } from "vitest";
import { automationStudioRecordJsonStringPiece } from "../string-piece.ts";

function pieces(text: string, units: number): string[] {
  const out: string[] = [];
  for (let from = 0; from < text.length || from === 0 && out.length === 0;) {
    const piece = automationStudioRecordJsonStringPiece(text, from, units);
    out.push(piece.text);
    if (piece.end === text.length) break;
    from = piece.end;
  }
  return out;
}

describe("bounded JSON string pieces", () => {
  it("concatenate to JSON.stringify without splitting surrogate pairs", () => {
    const samples = ["", "a", "\ud83d\ude00", "\ud800\ud800\udc00\udc00", "\u0000\"\\u2028\u00e9", "x".repeat(100)];
    for (const text of samples) for (const units of [1, 2, 3, 64]) {
      expect(pieces(text, units).join("")).toBe(JSON.stringify(text));
    }
    expect(pieces("\ud83d\ude00b", 1)).toEqual(["\"\ud83d\ude00", "b\""]);
  });
});
