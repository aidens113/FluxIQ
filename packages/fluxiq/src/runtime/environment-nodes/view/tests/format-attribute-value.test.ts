import { describe, expect, it } from "vitest";
import { formatEnvironmentAttributeValue } from "../format-attribute-value.ts";

const BREAKS = ["\n", "\r", "\r\n", "\u2028", "\u2029", "\u0085"];

describe("formatEnvironmentAttributeValue", () => {
  it("turns every kind of line break into one space in the value format", () => {
    for (const lineBreak of BREAKS) expect(formatEnvironmentAttributeValue(`one${lineBreak}[n0000] two`, "value")).toBe("one [n0000] two");
  });

  it("keeps every kind of line break out of the quoted and named formats", () => {
    for (const lineBreak of BREAKS) {
      for (const format of ["quoted", "named"] as const) {
        const written = formatEnvironmentAttributeValue(`one${lineBreak}two`, format);
        expect(written, `${JSON.stringify(lineBreak)} in ${format}`).not.toMatch(/[\r\n\u2028\u2029\u0085]/);
        expect(JSON.parse(written)).toBe(`one${lineBreak}two`);
      }
    }
  });

  it("keeps a list, map or box on one line too, and writes numbers and flags bare", () => {
    expect(formatEnvironmentAttributeValue(["a\u2028b", "c\u0085d"], "quoted")).not.toMatch(/[\r\n\u2028\u2029\u0085]/);
    expect(formatEnvironmentAttributeValue({ note: "x\u2029y" }, "value")).not.toMatch(/[\r\n\u2028\u2029\u0085]/);
    expect(formatEnvironmentAttributeValue(3, "value")).toBe("3");
    expect(formatEnvironmentAttributeValue(false, "quoted")).toBe("false");
  });
});
