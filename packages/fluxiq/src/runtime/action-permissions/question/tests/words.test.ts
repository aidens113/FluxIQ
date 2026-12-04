import { describe, expect, it } from "vitest";
import { automationStudioActionQuestionRead as read, automationStudioActionQuestionWords as words } from "../index.ts";

describe("what an act is on and with, in words", () => {
  it("names every target, with its place in the act where there is more than one", () => {
    expect(words([{ role: "target", kind: "row", name: "Night ferry" }], [])).toBe('"Night ferry"');
    expect(words([{ role: "from", kind: "row", name: "Night ferry" }, { role: "to", kind: "row", within: "Harbour" }, { role: "by", kind: "icon" }], [])).toBe('"Night ferry" (from), a row in "Harbour" (to) and an icon with no name (by)');
    expect(words([{ role: "target", kind: "row", later: true }], [])).toBe("the row of each row");
  });

  it("says every value or why not, and counts what does not fit", () => {
    expect(words([], [{ name: "text", value: "Hello" }, { name: "pin", left: "private" }, { name: "day", left: "later" }])).toBe('with text "Hello", pin (not shown here) and day (set when it runs)');
    expect(words([], [{ name: "text", value: "x".repeat(601) }])).toMatch(/" and 1 more characters$/u);
    expect(words([], Array.from({ length: 20 }, (_, at) => ({ name: `n${at}`, value: "y".repeat(500) })))).toMatch(/and 9 more values$/u);
  });

  it("never cuts or leaves out a target, whatever the values take", () => {
    const targets = Array.from({ length: 12 }, (_, at) => ({ role: `to.${at}`, kind: "row", name: `${"long ".repeat(60)}${at}` }));
    const said = words(targets, Array.from({ length: 40 }, (_, at) => ({ name: `n${at}`, value: "y".repeat(500) })));
    for (const { name } of targets) expect(said).toContain(`"${name}"`);
  });

  it("lets no name or value close its own quotes, break the line or turn the text around", () => {
    const said = words([{ role: "target", kind: "row", name: 'a" and "b\u202e\u0007\n<i>' }], [{ name: "t", value: "\u201cc\u201d" }]);
    expect(said).toBe(`"a' and 'b ‹i›" with t "'c'"`);
  });
});

describe("what a declaration gives for a question", () => {
  it("is read whole or not at all", () => {
    expect([read.targets(undefined), read.values(undefined)]).toEqual([[], []]);
    const target = { role: "target", kind: "row", name: "Night ferry", within: "Harbour" };
    expect(read.targets([target, { role: "to", kind: "row", later: true }])).toEqual([target, { role: "to", kind: "row", later: true }]);
    for (const bad of [{}, "x", [4], [{ role: "to" }], [{ ...target, name: "" }], [{ ...target, extra: 1 }], [{ ...target, later: false }], [target, null]]) expect([bad, read.targets(bad)]).toEqual([bad, undefined]);
    expect(read.values([{ name: "a", value: "" }, { name: "b", left: "later" }])).toEqual([{ name: "a", value: "" }, { name: "b", left: "later" }]);
    for (const bad of [{}, [{ name: "a" }], [{ name: "a", value: 4 }], [{ name: "a", left: "no" }], [{ name: "a", value: "x", left: "later" }], [{ name: "", value: "x" }]]) expect([bad, read.values(bad)]).toEqual([bad, undefined]);
  });
});
