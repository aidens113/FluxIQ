import { describe, expect, it } from "vitest";
import { formatEnvironmentAttributeValue } from "../format-attribute-value.ts";

const chars = (...codes: number[]): string => String.fromCharCode(...codes);
const [LS, PS, NEL] = [chars(0x2028), chars(0x2029), chars(0x85)];
const BREAKS = ["\n", "\r", "\r\n", LS, PS, NEL];
const LINE_BREAK_CLASS = new RegExp("[\\r\\n" + LS + PS + NEL + "]");
// Every C0 control, DEL, every C1 control, and the Unicode line and paragraph separators.
const FORBIDDEN = new RegExp("[" + chars(0x00) + "-" + chars(0x1f) + chars(0x7f) + "-" + chars(0x9f) + LS + PS + "]");

describe("formatEnvironmentAttributeValue", () => {
  it("writes one plain word bare in the value format, an address or a code included, and quotes anything else", () => {
    for (const word of ["button", "h1", "Größe", "価格", "/fares/night-ferry?deck#top", "v1.2", "a_b%20c~d+e&f@g", "#main", "7", "field:email", "https://fares.test/x"]) expect(formatEnvironmentAttributeValue(word, "value")).toBe(word);
    const others = ["", " ", "two words", "a · press", "·", "a:", ":a", "a::b", "name: value", "name=value", "a,b", "[n1]", '"quoted"', "'x'", "(withheld)", "-", `x${chars(0x3164)}press`, `x${chars(0x200b)}press`, "The environment is still changing; this view may be out of date."];
    for (const other of others) expect(formatEnvironmentAttributeValue(other, "value")).toBe(JSON.stringify(other));
  });

  it("keeps every kind of line break out of every format, the value whole", () => {
    for (const lineBreak of BREAKS) {
      for (const format of ["value", "quoted", "named"] as const) {
        const written = formatEnvironmentAttributeValue(`one${lineBreak}[n0000] two`, format);
        expect(written, `${JSON.stringify(lineBreak)} in ${format}`).not.toMatch(LINE_BREAK_CLASS);
        expect(JSON.parse(written)).toBe(`one${lineBreak}[n0000] two`);
      }
    }
  });

  it("keeps every other control character out of every format", () => {
    const controls = [0x00, 0x01, 0x07, 0x08, 0x09, 0x0b, 0x0c, 0x1b, 0x1f, 0x7f, 0x80, 0x9f].map((code) => chars(code));
    for (const control of controls) {
      const label = `U+${control.charCodeAt(0).toString(16)}`;
      for (const format of ["value", "quoted", "named"] as const) {
        expect(formatEnvironmentAttributeValue(`one${control}two`, format), `${label} in ${format}`).not.toMatch(FORBIDDEN);
      }
    }
    expect(JSON.parse(formatEnvironmentAttributeValue(`a${chars(0x09)}b${chars(0x0b)}c`, "value"))).toBe(`a${chars(0x09)}b${chars(0x0b)}c`);
  });

  it("keeps a list, map or box on one line too, and writes numbers and flags bare", () => {
    expect(formatEnvironmentAttributeValue([`a${LS}b`, `c${NEL}d`], "quoted")).not.toMatch(LINE_BREAK_CLASS);
    expect(formatEnvironmentAttributeValue({ note: `x${PS}y` }, "value")).not.toMatch(LINE_BREAK_CLASS);
    expect(formatEnvironmentAttributeValue(3, "value")).toBe("3");
    expect(formatEnvironmentAttributeValue(false, "quoted")).toBe("false");
  });
});
