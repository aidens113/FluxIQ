// t1131 finding 15: what a run was shown is kept once, however often it was shown, and the answer to "was this name
// shown" is the one the whole texts give.
import { describe, expect, it } from "vitest";
import { AutomationStudioActionPermissionGate } from "../gate.ts";
import { AutomationStudioActionPermissionShownText } from "../shown-text.ts";

/** A page of `lines` lines, its line `changed` written with `turn`. */
function page(lines: number, changed: number, turn: number): string {
  return Array.from({ length: lines }, (_, index) => `Row ${index}: the ${index % 7 === 0 ? "blue" : "red"} item number ${index * 37} costs ${index === changed ? `turn ${turn}` : index * 3} and can be ordered`).join("\n");
}

const normalised = (text: string): string => text.replace(/\s+/gu, " ").trim();

describe("what a run has been shown", () => {
  it("t1131 finding 15: a page looked at a thousand times is kept about once, and each look adds only what changed", () => {
    const shown = new AutomationStudioActionPermissionShownText();
    shown.note(page(1_500, 0, 0));
    const once = shown.keptChars;
    expect(once).toBeLessThan(normalised(page(1_500, 0, 0)).length * 1.01);
    const started = performance.now();
    for (let turn = 1; turn <= 1_000; turn += 1) shown.note(page(1_500, (turn * 13) % 1_500, turn));
    expect(shown.keptChars - once).toBeLessThan(1_000 * 6_000);
    expect(shown.keptChars).toBeLessThan(normalised(page(1_500, 0, 0)).length * 1_000 / 15);
    for (let turn = 1; turn <= 1_000; turn += 1) shown.note(page(1_500, (turn * 13) % 1_500, turn));
    const kept = shown.keptChars;
    for (let turn = 1; turn <= 1_000; turn += 50) shown.note(page(1_500, (turn * 13) % 1_500, turn));
    expect(shown.keptChars).toBe(kept);
    expect(performance.now() - started).toBeLessThan(60_000);
    expect(shown.holds("turn 1")).toBe(true);
    expect(shown.holds("turn 1000")).toBe(true);
    expect(shown.holds("turn 1001")).toBe(false);
  }, 90_000);

  it("t1131 finding 15: answers exactly as a search of every whole text does, at every length and place", () => {
    const shown = new AutomationStudioActionPermissionShownText();
    const texts = [page(300, 5, 1), page(300, 290, 2), "Place order", "a".repeat(30_000), "ab".repeat(4_000), `${"x".repeat(511)} Pay now ${"y".repeat(600)}`, "  Go \n on ", "caf\u00e9 \ud83d\ude00 " .repeat(900)].map((text) => {
      shown.note(text);
      return normalised(text);
    });
    const whole = (name: string): boolean => texts.some((text) => text.includes(name));
    let random = 7;
    const next = (below: number): number => {
      random = (Math.imul(random, 1_103_515_245) + 12_345) & 0x7fffffff;
      return random % below;
    };
    for (let round = 0; round < 3_000; round += 1) {
      const text = texts[next(texts.length)]!;
      const length = 1 + next(round % 5 === 0 ? 5_000 : round % 2 === 0 ? 513 : 60);
      const from = next(text.length);
      const cutOut = text.slice(from, from + length);
      expect(shown.holds(cutOut)).toBe(true);
      const altered = `${cutOut.slice(0, -1)}${next(2) === 0 ? "Q" : "ed"}`;
      expect(shown.holds(altered)).toBe(whole(altered));
    }
    for (const name of ["Pay now", "Go on", "Go  on", "order Place", "", "red item number 37 costs 3 and can be ordered Row 2: the red"]) expect(shown.holds(name)).toBe(whole(name));
  }, 60_000);

  it("t1131 finding 15: a gate names a control shown in any of a thousand looks, and no other", async () => {
    const gate = new AutomationStudioActionPermissionGate({ stage: "authoring" });
    for (let turn = 0; turn < 1_000; turn += 1) gate.observe({ view: `${page(80, 40, turn)}\nbutton Confirm delivery ${turn}` });
    expect(gate.carriedControlName("Confirm delivery 3")).toBe("Confirm delivery 3");
    expect(gate.carriedControlName("Confirm  delivery 999")).toBe("Confirm delivery 999");
    expect(gate.carriedControlName("Confirm delivery 1000")).toBeNull();
  }, 60_000);
});
