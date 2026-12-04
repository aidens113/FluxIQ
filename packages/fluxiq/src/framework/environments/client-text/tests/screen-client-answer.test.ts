// What a client says as a model may read it: only a span that repeats a held
// value is replaced, and everything else it said stands.

import { environmentHeldValues, environmentTextHoldsValue } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { screenEnvironmentClientAnswer } from "../index.ts";

const said = (message: string, ...held: unknown[]): string => screenEnvironmentClientAnswer({ message }, environmentHeldValues(held), "kiosk.tap.failed").message;

describe("a client's message", () => {
  it("has only the span that repeats a held value replaced, whole tokens, in any case or spelling of a number", () => {
    expect(said("Timed out on screen/actions/pay after 3 tries", "screen/actions/pay")).toBe("Timed out on [withheld] after 3 tries");
    expect(said("Sent 4,821.00 to ACCT 99121.", 4821, "acct-99121")).toBe("Sent [withheld] to [withheld].");
    expect(said("Connection on", "on")).toBe("Connection [withheld]");
    expect(said("SAVE, then save again", "save")).toBe("[withheld], then [withheld] again");
    expect(said("version 1.2.3 is out", 2)).toBe("version [withheld] is out");
    expect(said("ΟΔΟΣ closed", "ΟΔΟΣ.Α", "ΟΔΟΣ")).toBe("[withheld] closed");
  });

  it("has every place replaced where values overlap, share a start or lie in one another", () => {
    expect(said("a b c d e", "a b c", "c d")).toBe("[withheld] e");
    expect(said("x a b y", "a b z", "b")).toBe("x a [withheld] y");
    expect(said("x a b c y", "b", "a b c d", "c y z")).toBe("x a [withheld] c y");
    expect(said("a a b", "a b")).toBe("a [withheld]");
  });

  it("is exactly as it was when it repeats none", () => {
    const text = "Café ① – “two”  spaces";
    expect(said(text, "three", 40)).toBe(text);
    expect(said(text)).toBe(text);
    expect(said("", "x")).toBe("");
  });

  it("never says what stood there, whatever the text is", () => {
    const words = ["pay", "desk", "4821", "4,821", "ferry", "tour", "9"];
    const values = ["desk ferry", "4821", "tour pay desk", "9"];
    for (let index = 0; index < 400; index += 1) {
      const text = Array.from({ length: 12 }, (_, at) => words[(index * 7 + at * at * 3 + (index >> 3) * at) % words.length]).join(index % 2 ? " " : "-");
      const out = said(text, ...values);
      expect(environmentTextHoldsValue(out, environmentHeldValues(values)), text).toBe(false);
      expect(out === text).toBe(!environmentTextHoldsValue(text, environmentHeldValues(values)));
    }
  });
});

describe("the rest of an answer", () => {
  const held = environmentHeldValues(["r-pay", "desk-5521", 4821]);

  it("has its failure's words screened, and a code that repeats a held value becomes the result's own", () => {
    const failure = { category: "unexpected_state", code: "r-pay.gone", retryable: false, expected: "desk-5521 to stay", actual: "r-pay was gone" } as unknown as AutomationStudioFailureRecord;
    expect(screenEnvironmentClientAnswer({ error: "failed.r-pay", failure, status: "failed" }, held, "kiosk.tap.failed"))
      .toEqual({ error: "kiosk.tap.failed", failure: { category: "unexpected_state", code: "kiosk.tap.failed", retryable: false, expected: "[withheld] to stay", actual: "[withheld] was gone" }, status: "failed" });
    expect(screenEnvironmentClientAnswer({ error: "terminal.busy" }, held, "kiosk.tap.failed")).toEqual({ error: "terminal.busy" });
  });

  it("has every string, key and number in its data screened, and loses no key", () => {
    const data = { title: "Harbour tour", note: "at desk-5521", count: 4821, price: 12.5, list: ["r-pay", true, null], "on r-pay": 1, "on desk-5521": 2, "on [withheld]": 3 };
    expect(screenEnvironmentClientAnswer({ data }, held, "code").data)
      .toEqual({ title: "Harbour tour", note: "at [withheld]", count: "[withheld]", price: 12.5, list: ["[withheld]", true, null], "on [withheld]": 1, "on [withheld] #2": 2, "on [withheld] #3": 3 });
  });
});

describe("the screen's work", () => {
  it("grows with the size of the text and of what is held, not with the two multiplied", () => {
    const took = (count: number): number => {
      const text = `${"a ".repeat(count)}b`;
      const held = environmentHeldValues([`${"a ".repeat(count)}c`, ...Array.from({ length: count }, (_, index) => `a x${index}`)]);
      const started = performance.now();
      expect(screenEnvironmentClientAnswer({ message: text }, held, "code").message).toBe(text);
      return performance.now() - started;
    };
    took(2_000);
    const small = Math.min(took(4_000), took(4_000), took(4_000));
    const large = Math.min(took(64_000), took(64_000));
    // Sixteen times the size: sixteen times the work, where the two multiplied would be 256.
    expect((large + 20) / (small + 20)).toBeLessThan(64);
  });
});
