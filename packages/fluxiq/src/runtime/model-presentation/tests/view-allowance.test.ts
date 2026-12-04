// The one model-view allowance (estimated tokens, UTF-8 bytes / 3) and what a site does past it.
import { describe, expect, it } from "vitest";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewAllowance, modelViewFirst, modelViewFirstAndLast, modelViewLast, modelViewLeftOutSaid, modelViewText, modelViewTokens } from "../index.ts";

describe("the model-view allowance", () => {
  it("estimates tokens as UTF-8 bytes over three, never more precisely", () => {
    expect(modelViewTokens("abc")).toBe(1);
    expect(modelViewTokens("abcd")).toBe(2);
    expect(modelViewTokens("\u00e9\u00e9")).toBe(2);
    expect(modelViewTokens({ a: 1 })).toBe(Math.ceil(7 / 3));
  });

  it("keeps every entry while they fit, in order", () => {
    const entries = Array.from({ length: 500 }, (_, index) => `entry ${index}`);
    expect(modelViewFirst(entries, MODEL_VIEW_ALLOWANCE_TOKENS)).toEqual({ shown: entries, leftOut: 0 });
    expect(modelViewLast(entries, MODEL_VIEW_ALLOWANCE_TOKENS)).toEqual({ shown: entries, leftOut: 0 });
    expect(modelViewFirstAndLast(entries, MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens, (entry) => entry).leftOut).toBe(0);
  });

  it("past the allowance keeps the leading, trailing, or first-and-last entries that fit, and counts the rest", () => {
    const entries = Array.from({ length: 50 }, (_, index) => `${index}:${"x".repeat(2_000)}`);
    const first = modelViewFirst(entries, MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(first.shown[0]).toBe(entries[0]);
    expect(first.shown.length + first.leftOut).toBe(50);
    expect(first.leftOut).toBeGreaterThan(0);
    expect(modelViewTokens(first.shown.join("")) - first.shown.length).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    const last = modelViewLast(entries, MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(last.shown.at(-1)).toBe(entries[49]);
    expect(last.shown.length + last.leftOut).toBe(50);
    const ends = modelViewFirstAndLast(entries, MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens, (entry) => entry);
    expect(ends.shown[0]).toBe(entries[0]);
    expect(ends.shown.at(-1)).toBe(entries[49]);
    expect(ends.shown.length + ends.leftOut).toBe(50);
  });

  it("takes an allowance of its own for a site that shares a prompt", () => {
    expect(modelViewFirst(["aaaaaa", "bbbbbb", "cccccc"], 3).shown).toEqual(["aaaaaa"]);
  });

  it("keeps text whole while it fits and otherwise its leading part, with the estimated tokens left out", () => {
    expect(modelViewText("short", MODEL_VIEW_ALLOWANCE_TOKENS)).toEqual({ text: "short", leftOutTokens: 0 });
    const long = "\u00e9".repeat(40_000);
    const cut = modelViewText(long, MODEL_VIEW_ALLOWANCE_TOKENS);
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

  it("t1131 finding 11: a section's many fields and entries draw on one allowance, never more", () => {
    const allowance = modelViewAllowance();
    const fields = Array.from({ length: 300 }, (_, index) => allowance.text(`field${index} ${"w".repeat(3_000)}`));
    // Whole while it lasts, then each field says in one short sentence that it was left out.
    expect(fields[0]).toBe(`field0 ${"w".repeat(3_000)}`);
    const spent = modelViewTokens(fields.slice(0, 19));
    expect(spent).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    const past = fields.slice(60);
    expect(past.every((field) => field.length < 120 && field.includes("estimated") && field.includes("left out"))).toBe(true);
    expect(allowance.left).toBe(0);
  });

  it("t1131 finding 11: entries drawn from one allowance stop where it ends and say how many were left out", () => {
    const allowance = modelViewAllowance(1_000);
    const entries = Array.from({ length: 500 }, (_, index) => `entry ${index} ${"e".repeat(300)}`);
    const fit = allowance.first(entries);
    expect(modelViewTokens(fit.shown)).toBeLessThanOrEqual(1_000);
    expect(fit.shown.length + fit.leftOut).toBe(500);
    expect(allowance.first(["more"]).shown).toEqual([]);
  });

  it("t1131 finding 11: text and entries below the allowance are kept whole", () => {
    const allowance = modelViewAllowance();
    expect(allowance.text("a short field")).toBe("a short field");
    const entries = ["one", "two", "three"];
    expect(allowance.first(entries)).toEqual({ shown: entries, leftOut: 0 });
  });

  it("t1131 finding 11: a last entry far larger than the allowance is shortened to fit, and nothing returned exceeds it", () => {
    const entries = [...Array.from({ length: 40 }, (_, index) => `early ${index} ${"x".repeat(600)}`), `last ${"z".repeat(2_000_000)}`];
    const shortened = (entry: string, tokens: number): string => modelViewAllowance(tokens).text(entry);
    const fit = modelViewFirstAndLast(entries, MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens, shortened);
    expect(fit.lastLeftOut).toBe(false);
    expect(fit.shown.at(-1)!.startsWith("last ")).toBe(true);
    expect(modelViewTokens(fit.shown)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS + fit.shown.length);
    expect(fit.shown.length + fit.leftOut).toBe(41);
  });

  it("t1131 finding 11: a last entry whose shortening still does not fit is not shown, and the result says so", () => {
    const fit = modelViewFirstAndLast(["a".repeat(300_000)], 100, modelViewTokens, (entry) => entry);
    expect(fit).toEqual({ shown: [], leftOut: 0, lastLeftOut: true });
  });
});
