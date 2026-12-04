// A Repeat's opening words say a count only where its author wrote one: with none, no count of passes ends it (t1131).
import { describe, expect, it } from "vitest";
import { outlineControlWords } from "../control.ts";

const repeat = (most?: number) => ({ id: "again", definitionId: "builtin.control.repeat", ...(most === undefined ? {} : { parameterValues: { most } }) });

describe("a Repeat's opening words", () => {
  it("names the author's count, and none where none was written", () => {
    expect(outlineControlWords(repeat(5), undefined)).toBe("Repeat, at most 5 times:");
    expect(outlineControlWords(repeat(), undefined)).toBe("Repeat until there is nothing more:");
  });
});
