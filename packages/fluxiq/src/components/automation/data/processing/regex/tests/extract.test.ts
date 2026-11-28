import { describe, expect, it } from "vitest";
import { extractRegex } from "../index.ts";

describe("portable RE2 extraction", () => {
  it("supports first/all matching, flags and optional versus empty captures", () => {
    expect(extractRegex("ABC\nabc", "^abc$", "im", "all").matches.map((match) => [match.text, match.start, match.end])).toEqual([["ABC", 0, 3], ["abc", 4, 7]]);
    expect(extractRegex("a\nb", "a.b", "s").matches[0]?.text).toBe("a\nb");
    expect(extractRegex("b", "(?P<optional>a)?(?P<present>b)").matches[0]).toMatchObject({ groups: [null, "b"], named: { optional: null, present: "b" } });
    expect(extractRegex("b", "(a*)").matches[0]?.groups).toEqual([""]);
    expect(extractRegex("xyz", "none")).toEqual({ matched: false, matches: [] });
  });

  it("uses UTF-16 offsets while advancing empty matches by Unicode characters", () => {
    expect(extractRegex("\u{1f600}a", ".", "", "all").matches.map((match) => [match.text, match.start, match.end])).toEqual([["\u{1f600}", 0, 2], ["a", 2, 3]]);
    expect(extractRegex("\u{1f600}a", "", "", "all").matches.map((match) => [match.start, match.end])).toEqual([[0, 0], [2, 2], [3, 3]]);
    expect(extractRegex("\u03b1\u03b2", "\\p{L}+").matches[0]?.text).toBe("\u03b1\u03b2");
  });

  it("refuses unsupported syntax and flags rather than falling back to native matching", () => {
    for (const pattern of ["(a)\\1", "(?=a)", "(?<=a)b", "["]) expect(() => extractRegex("aa", pattern)).toThrow();
    for (const flags of ["g", "u", "y", "ii"]) expect(() => extractRegex("aa", "a", flags)).toThrow();
    expect(() => extractRegex(null as unknown as string, "a")).toThrow();
  });

  it("finishes adversarial repetition and retains every long-source match", () => {
    expect(extractRegex(`${"a".repeat(30000)}!`, "(a+)+$")).toEqual({ matched: false, matches: [] });
    const text = "x".repeat(10002);
    expect(extractRegex(text, "x", "", "all").matches).toHaveLength(10002);
    expect(extractRegex("x".repeat(80 * 1024), "x+$").matches[0]?.text).toHaveLength(80 * 1024);
  });

  it("writes prototype-named capture names as own data", () => {
    const matched = extractRegex("ab", "(?P<__proto__>a)(?P<constructor>b)").matches[0]!;
    expect(Object.hasOwn(matched.named, "__proto__")).toBe(true);
    expect(matched.named["__proto__"]).toBe("a");
    expect(matched.named["constructor"]).toBe("b");
    expect(Object.getPrototypeOf(matched.named)).toBe(Object.prototype);
  });
});
