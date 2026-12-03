// The one model-view allowance (estimated tokens, UTF-8 bytes / 3) and what a site does past it.
import { describe, expect, it } from "vitest";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewFirst, modelViewFirstAndLast, modelViewLast, modelViewLeftOutSaid, modelViewText, modelViewTokens } from "../index.ts";

describe("the model-view allowance", () => {
  it("estimates tokens as UTF-8 bytes over three, never more precisely", () => {
    expect(modelViewTokens("abc")).toBe(1);
    expect(modelViewTokens("abcd")).toBe(2);
    expect(modelViewTokens("\u00e9\u00e9")).toBe(2);
    expect(modelViewTokens({ a: 1 })).toBe(Math.ceil(7 / 3));
  });

  it("keeps every entry while they fit, in order", () => {
    const entries = Array.from({ length: 500 }, (_, index) => `entry ${index}`);
    expect(modelViewFirst(entries)).toEqual({ shown: entries, leftOut: 0 });
    expect(modelViewLast(entries)).toEqual({ shown: entries, leftOut: 0 });
    expect(modelViewFirstAndLast(entries).leftOut).toBe(0);
  });

  it("past the allowance keeps the leading, trailing, or first-and-last entries that fit, and counts the rest", () => {
    const entries = Array.from({ length: 50 }, (_, index) => `${index}:${"x".repeat(2_000)}`);
    const first = modelViewFirst(entries);
    expect(first.shown[0]).toBe(entries[0]);
    expect(first.shown.length + first.leftOut).toBe(50);
    expect(first.leftOut).toBeGreaterThan(0);
    expect(modelViewTokens(first.shown.join("")) - first.shown.length).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    const last = modelViewLast(entries);
    expect(last.shown.at(-1)).toBe(entries[49]);
    expect(last.shown.length + last.leftOut).toBe(50);
    const ends = modelViewFirstAndLast(entries);
    expect(ends.index[0]).toBe(0);
    expect(ends.index.at(-1)).toBe(49);
    expect(ends.index.length + ends.leftOut).toBe(50);
  });

  it("takes an allowance of its own for a site that shares a prompt", () => {
    expect(modelViewFirst(["aaaaaa", "bbbbbb", "cccccc"], 3).shown).toEqual(["aaaaaa"]);
  });

  it("keeps text whole while it fits and otherwise its leading part, with the estimated tokens left out", () => {
    expect(modelViewText("short")).toEqual({ text: "short", leftOutTokens: 0 });
    const long = "\u00e9".repeat(40_000);
    const cut = modelViewText(long);
    expect(cut.leftOutTokens).toBeGreaterThan(0);
    expect(long.startsWith(cut.text)).toBe(true);
    expect(Buffer.byteLength(cut.text, "utf8")).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS * 3);
  });

  it("says what was left out in plain words and names the figure as an estimate", () => {
    const said = modelViewLeftOutSaid(4, "steps", "Ask again.");
    expect(said).toContain("4 more steps");
    expect(said).toContain("estimated");
    expect(said).toContain("Ask again.");
  });
});
