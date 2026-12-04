// The host's statement of what a press changed is carried whole, however many lines it holds (the
// old limit withheld a statement of more than sixteen lines altogether).
import { describe, expect, it } from "vitest";
import { automationStudioLlmDraftStatementChanged } from "../changed.ts";

describe("a call's statement of what a press changed", () => {
  it("carries every line, past the old sixteen", () => {
    const words = Array.from({ length: 40 }, (_, index) => `Row ${index}`);
    const evidence = { page: words.join("\n") };
    const lines = words.map((each) => ({ words: each, how: "appeared" }));
    expect(automationStudioLlmDraftStatementChanged(lines, evidence)).toEqual(lines);
  });

  it("still withholds a line that is not plain or was never shown, and keeps the rest", () => {
    const evidence = { page: "Basket updated" };
    expect(automationStudioLlmDraftStatementChanged([{ words: "Basket updated", how: "appeared" }, { words: "Never shown", how: "went" }], evidence)).toEqual([{ words: "Basket updated", how: "appeared" }]);
  });
});
