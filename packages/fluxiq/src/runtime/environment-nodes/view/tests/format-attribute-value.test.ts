import { describe, expect, it } from "vitest";
import { formatEnvironmentAttributeValue } from "../format-attribute-value.ts";

const chars = (...codes: number[]): string => String.fromCharCode(...codes);
const [LS, PS, NEL] = [chars(0x2028), chars(0x2029), chars(0x85)];
const BREAKS = ["\n", "\r", "\r\n", LS, PS, NEL];
const LINE_BREAK_CLASS = new RegExp("[\\r\\n" + LS + PS + NEL + "]");
// Every C0 control, DEL, every C1 control, and the Unicode line and paragraph separators.
const FORBIDDEN = new RegExp("[" + chars(0x00) + "-" + chars(0x1f) + chars(0x7f) + "-" + chars(0x9f) + LS + PS + "]");

describe("formatEnvironmentAttributeValue", () => {
  it("turns every kind of line break into one space in the value format", () => {
    for (const lineBreak of BREAKS) expect(formatEnvironmentAttributeValue(`one${lineBreak}[n0000] two`, "value")).toBe("one [n0000] two");
  });

  it("keeps every kind of line break out of the quoted and named formats", () => {
    for (const lineBreak of BREAKS) {
      for (const format of ["quoted", "named"] as const) {
        const written = formatEnvironmentAttributeValue(`one${lineBreak}two`, format);
        expect(written, `${JSON.stringify(lineBreak)} in ${format}`).not.toMatch(LINE_BREAK_CLASS);
        expect(JSON.parse(written)).toBe(`one${lineBreak}two`);
      }
    }
  });

  it("escapes every other control character in the value format, and keeps them out of the quoted and named formats", () => {
    const controls = [0x00, 0x01, 0x07, 0x08, 0x09, 0x0b, 0x0c, 0x1b, 0x1f, 0x7f, 0x80, 0x9f].map((code) => chars(code));
    for (const control of controls) {
      const label = `U+${control.charCodeAt(0).toString(16)}`;
      expect(formatEnvironmentAttributeValue(`one${control}two`, "value"), `${label} in value`).not.toMatch(FORBIDDEN);
      for (const format of ["quoted", "named"] as const) {
        expect(formatEnvironmentAttributeValue(`one${control}two`, format), `${label} in ${format}`).not.toMatch(FORBIDDEN);
      }
    }
    expect(formatEnvironmentAttributeValue("a\tb", "value")).toBe("a\\u0009b");
    expect(formatEnvironmentAttributeValue(`a${chars(0x0b)}b${chars(0x0c)}c`, "value")).toBe("a\\u000bb\\u000cc");
    expect(formatEnvironmentAttributeValue("a\nb", "value")).toBe("a b");
  });

  it("keeps a list, map or box on one line too, and writes numbers and flags bare", () => {
    expect(formatEnvironmentAttributeValue([`a${LS}b`, `c${NEL}d`], "quoted")).not.toMatch(LINE_BREAK_CLASS);
    expect(formatEnvironmentAttributeValue({ note: `x${PS}y` }, "value")).not.toMatch(LINE_BREAK_CLASS);
    expect(formatEnvironmentAttributeValue(3, "value")).toBe("3");
    expect(formatEnvironmentAttributeValue(false, "quoted")).toBe("false");
  });
});
