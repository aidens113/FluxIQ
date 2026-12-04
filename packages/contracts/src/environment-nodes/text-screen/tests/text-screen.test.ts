// A client's own words screened for secrets: only a span that repeats one is
// replaced, everything else it said stands, and a value that could be any
// ordinary word is never searched for.

import { describe, expect, it } from "vitest";
import { environmentTextTokens } from "../split-tokens.ts";
import { environmentHeldValues, environmentTextScreen } from "../index.ts";

const said = (text: string, ...values: unknown[]): string => environmentTextScreen(environmentHeldValues(values), [text]).screened(text);
const holds = (text: string, ...values: unknown[]): boolean => environmentTextScreen(environmentHeldValues(values), [text]).repeats(text);

describe("a text screened for secrets", () => {
  it("has only the span that repeats one replaced, whole tokens, in any case or spelling of a number", () => {
    expect(said("Timed out on vault/drawer/7 after 3 tries", "vault/drawer/7")).toBe("Timed out on [withheld] after 3 tries");
    expect(said("Sent 4,821.00 to ACCT 99121.", 4821, "acct-99121")).toBe("Sent [withheld] to [withheld].");
    expect(said("TIDEWATER, then tidewater again", "Tidewater")).toBe("[withheld], then [withheld] again");
    expect(said("version 1.2345.3 is out", 2345)).toBe("version [withheld] is out");
    expect(said("ΟΔΟΣΣΣΣΣ closed", "ΟΔΟΣΣΣΣΣ.Α", "ΟΔΟΣΣΣΣΣ")).toBe("[withheld] closed");
  });

  it("is searched by Unicode letters and digits, and a value is never found inside a longer word", () => {
    expect(holds("under tidewaters", "tidewater")).toBe(false);
    expect(holds("(tidewater)", "tidewater")).toBe(true);
    expect(holds("un caféautomate noir", "caféautomate")).toBe(true);
    expect(holds("caféautomates", "caféautomate")).toBe(false);
    expect(holds("мировойрынок", "мировой1")).toBe(false);
  });

  it("compares numbers as numbers, in several spellings", () => {
    for (const text of ["code 4821", "code 4821.00", "code 4,821", "code 4821.0.", "pay (4,821)", "x:4821;"]) expect(holds(text, 4821), text).toBe(true);
    for (const held of ["4821", "4,821", "4821.00"]) expect(holds("total 4821", held), held).toBe(true);
    expect(holds("total 4,821.50", 4821.5)).toBe(true);
    expect(holds("total 4.821,50", 4821.5)).toBe(true);
    for (const text of ["code 48210", "code 482", "code 4821x", "code a4821", "code 4821.5"]) expect(holds(text, 4821), text).toBe(false);
  });

  it("finds a value of several words only as those words in order", () => {
    expect(holds("Ship to 12, Elm  Street, Springfield", "12 elm street")).toBe(true);
    for (const text of ["Ship to 12 Oak Street", "Elm 12 Street", "Ship to Elm Street", "Ship to 12 Elm"]) expect(holds(text, "12 Elm Street"), text).toBe(false);
  });

  it("has every place replaced where values overlap, share a start or lie in one another", () => {
    const words = (text: string): string => text.replace(/[a-z]/gu, (letter) => `${letter}000${letter}`);
    const over = (text: string, ...values: string[]): string => said(words(text), ...values.map(words));
    expect(over("a b c d e", "a b c", "c d")).toBe(`[withheld] ${words("e")}`);
    expect(over("x a b y", "a b z", "b")).toBe(`${words("x a")} [withheld] ${words("y")}`);
    expect(over("x a b c y", "b", "a b c d", "c y z")).toBe(`${words("x a")} [withheld] ${words("c y")}`);
    expect(over("a a b", "a b")).toBe(`${words("a")} [withheld]`);
  });

  it("is exactly as it was when it repeats none", () => {
    const text = "Café ① – “two”  spaces";
    expect(said(text, "three000", 4000)).toBe(text);
    expect(said(text)).toBe(text);
    expect(said("", "x000")).toBe("");
  });

  it("never says what stood there, whatever the text is", () => {
    const words = ["paying", "desk77", "4821", "4,821", "ferry12", "tour12", "9137"];
    const values = ["desk77 ferry12", "4821", "tour12 paying desk77", "9137"];
    // By hand: some run of the text's tokens is a value's tokens.
    const found = (text: string): boolean => {
      const tokens = environmentTextTokens(text);
      return values.map(environmentTextTokens).some((value) => tokens.some((_token, at) => value.every((keys, offset) => keys.some((key) => tokens[at + offset]?.includes(key)))));
    };
    for (let index = 0; index < 400; index += 1) {
      const text = Array.from({ length: 12 }, (_, at) => words[(index * 7 + at * at * 3 + (index >> 3) * at) % words.length]).join(index % 2 ? " " : "-");
      const out = said(text, ...values);
      expect(found(out), text).toBe(false);
      expect(out === text).toBe(!found(text));
    }
  });
});

describe("the values a text is searched for", () => {
  it("are none that is too short or too ordinary to be told apart", () => {
    for (const value of ["on", "a", "item", "Adult", "harbour", "12", "999", 30, 12.5, "true", "a b c", "", "   ", "...", "--"]) expect(holds(`${String(value)} is one of on a item Adult harbour 12 999 30 12.5 true a b c`, value), String(value)).toBe(false);
    for (const value of ["4821", 4821, "PIN-7F3Q", "ab12", "tidewater", "Room 12", "correct horse"]) expect(holds(`it is ${String(value)} there`, value), String(value)).toBe(true);
  });

  it("are the values of lists, maps and boxes, and not flags, keys or what is no value", () => {
    expect(holds("the blue-4417 one", ["red-0001", "blue-4417"])).toBe(true);
    expect(holds("the blue-4417 one", { code: "blue-4417" })).toBe(true);
    expect(holds("the colour77 one", { colour77: "blue-4417" })).toBe(false);
    expect(holds("width 6400", { x: 0, y: 12, width: 6400, height: 480 })).toBe(true);
    expect(holds("it is true", true)).toBe(false);
    expect(holds("anything", null, undefined, Number.NaN, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("are found nested however deep, and one that holds itself is read once", () => {
    let nested: unknown = "attic-4417";
    for (let level = 0; level < 10_000; level += 1) nested = level % 2 === 0 ? [nested] : { inner: nested };
    expect(holds("Open attic-4417", nested)).toBe(true);
    const loop: Record<string, unknown> = { name: "attic-4417" };
    loop.self = loop;
    expect(holds("Open attic-4417", loop)).toBe(true);
  });
});

describe("the screen's work", () => {
  it("grows with the size of the text and of what is held, not with the two multiplied", () => {
    const took = (count: number): number => {
      const text = `${"a000 ".repeat(count)}b000`;
      const held = environmentHeldValues([`${"a000 ".repeat(count)}c000`, ...Array.from({ length: count }, (_, index) => `a000 x${index}`)]);
      const started = performance.now();
      expect(environmentTextScreen(held, [text]).screened(text)).toBe(text);
      return performance.now() - started;
    };
    took(2_000);
    const small = Math.min(took(4_000), took(4_000), took(4_000));
    const large = Math.min(took(64_000), took(64_000));
    // Sixteen times the size: sixteen times the work, where the two multiplied would be 256.
    expect((large + 20) / (small + 20)).toBeLessThan(64);
  }, 60_000);
});
