import { describe, expect, it } from "vitest";
import {
  ENVIRONMENT_TEXT_WITHHELD_SENTENCE,
  environmentHeldValues,
  environmentTextHoldsValue,
  environmentValueHoldsValue,
  screenEnvironmentText
} from "../index.ts";

const holds = (text: string, ...values: unknown[]): boolean => environmentTextHoldsValue(text, environmentHeldValues(values));

describe("environmentTextHoldsValue", () => {
  it("finds a value only as a whole token, never inside a longer word", () => {
    expect(holds("Connection lost", "on")).toBe(false);
    expect(holds("Turn on the oven", "on")).toBe(true);
    expect(holds("onward", "on")).toBe(false);
    expect(holds("bacon", "con")).toBe(false);
    expect(holds("(on)", "on")).toBe(true);
    expect(holds("on-off", "on")).toBe(true);
    expect(holds("on", "on")).toBe(true);
  });

  it("ignores case", () => {
    expect(holds("PLEASE SAVE NOW", "save")).toBe(true);
    expect(holds("please save now", "SAVE")).toBe(true);
  });

  it("uses Unicode letters for boundaries", () => {
    expect(holds("un café noir", "café")).toBe(true);
    expect(holds("cafeteria", "caf")).toBe(false);
    expect(holds("cafés", "caf")).toBe(false);
    expect(holds("Привет мир", "мир")).toBe(true);
    expect(holds("мировой", "мир")).toBe(false);
    expect(holds("ÉCOLE", "école")).toBe(true);
  });

  it("compares numbers as numbers, in several spellings", () => {
    for (const text of ["code 4821", "code 4821.00", "code 4,821", "code 4821.0.", "pay (4,821)", "x:4821;"]) expect(holds(text, 4821), text).toBe(true);
    for (const held of ["4821", "4,821", "4821.00"]) expect(holds("total 4821", held), held).toBe(true);
    expect(holds("total 4821.5", 4821.5)).toBe(true);
    expect(holds("total 4,821.50", 4821.5)).toBe(true);
    expect(holds("total 4.821,50", 4821.5)).toBe(true);
    expect(holds("1,5 kg", 1.5)).toBe(true);
    expect(holds("code 48210", 4821)).toBe(false);
    expect(holds("code 482", 4821)).toBe(false);
    expect(holds("code 4821x", 4821)).toBe(false);
    expect(holds("code a4821", 4821)).toBe(false);
    expect(holds("code 4821.5", 4821)).toBe(false);
    expect(holds("version 1.2.3", 12)).toBe(false);
  });

  it("finds a value of several words only as those words in order", () => {
    expect(holds("Ship to 12 Elm Street, Springfield", "12 Elm Street")).toBe(true);
    expect(holds("Ship to 12, Elm  Street", "12 elm street")).toBe(true);
    expect(holds("Ship to 12 Oak Street", "12 Elm Street")).toBe(false);
    expect(holds("Elm 12 Street", "12 Elm Street")).toBe(false);
    expect(holds("Ship to Elm Street", "12 Elm Street")).toBe(false);
    expect(holds("Ship to 12 Elm", "12 Elm Street")).toBe(false);
  });

  it("holds the values of lists, maps and boxes, and not flags, keys or blanks", () => {
    expect(holds("the red one", ["blue", "red"])).toBe(true);
    expect(holds("the red one", { colour: "red" })).toBe(true);
    expect(holds("the red one", { colour: "blue" })).toBe(false);
    expect(holds("the colour one", { colour: "blue" })).toBe(false);
    expect(holds("width 640", { x: 0, y: 12, width: 640, height: 480 })).toBe(true);
    expect(holds("it is true", true)).toBe(false);
    expect(holds("anything at all", "")).toBe(false);
    expect(holds("anything at all", "   ", "\n\t")).toBe(false);
    expect(holds("anything... at all", "...", "--")).toBe(false);
    expect(holds("anything", null, undefined, Number.NaN, Number.POSITIVE_INFINITY)).toBe(false);
    expect(holds("", "x")).toBe(false);
    expect(holds("anything")).toBe(false);
  });

  it("holds several values and finds any of them", () => {
    expect(holds("alpha beta", "gamma", "beta")).toBe(true);
    expect(holds("alpha beta", "gamma", "delta")).toBe(false);
  });
});

describe("environmentValueHoldsValue", () => {
  const held = environmentHeldValues(["Secret Plan", 4821]);

  it("looks at every string, number and key inside a JSON value", () => {
    expect(environmentValueHoldsValue({ note: "see the secret plan today" }, held)).toBe(true);
    expect(environmentValueHoldsValue({ nested: [{ deep: [1, 4821] }] }, held)).toBe(true);
    expect(environmentValueHoldsValue({ "Secret Plan": 1 }, held)).toBe(true);
    expect(environmentValueHoldsValue({ id: "4,821" }, held)).toBe(true);
  });

  it("does not match across strings, inside longer words or in flags", () => {
    expect(environmentValueHoldsValue({ a: "secret", b: "plan" }, held)).toBe(false);
    expect(environmentValueHoldsValue({ a: "secretplan", n: 48210, ok: true, none: null }, held)).toBe(false);
    expect(environmentValueHoldsValue([], held)).toBe(false);
    expect(environmentValueHoldsValue("plain", held)).toBe(false);
    expect(environmentValueHoldsValue(undefined, held)).toBe(false);
  });

  it("survives a value that refers to itself", () => {
    const loop: Record<string, unknown> = { name: "fine" };
    loop.self = loop;
    expect(environmentValueHoldsValue(loop, held)).toBe(false);
  });

  it("reads a value, and holds a value, nested however deep", () => {
    const nested = (deepest: unknown): unknown => {
      let value = deepest;
      for (let level = 0; level < 10_000; level += 1) value = level % 2 === 0 ? [value] : { inner: value };
      return value;
    };
    expect(environmentValueHoldsValue(nested("Open the secret plan"), held)).toBe(true);
    expect(environmentValueHoldsValue(nested("Open the plan"), held)).toBe(false);
    expect(holds("Open the attic", nested("attic"))).toBe(true);
  });
});

describe("screenEnvironmentText", () => {
  const held = environmentHeldValues(["Secret Plan"]);

  it("returns text that holds nothing unchanged", () => {
    expect(screenEnvironmentText("Nothing here", held, "environment.test")).toBe("Nothing here");
  });

  it("replaces the whole text with the fixed sentence and the code, never a part", () => {
    const screened = screenEnvironmentText("Open the Secret Plan now, please", held, "environment.test");
    expect(screened).toBe(`${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment.test)`);
    expect(screened.toLowerCase()).not.toContain("secret");
    expect(ENVIRONMENT_TEXT_WITHHELD_SENTENCE).not.toMatch(/\d/);
  });
});
