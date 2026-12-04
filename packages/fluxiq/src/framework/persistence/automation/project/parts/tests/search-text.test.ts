import { describe, expect, it } from "vitest";
import { partSearchMatch } from "../search-text.ts";

describe("partSearchMatch", () => {
  it("quotes each distinct word once, lower-cased, and joins them with OR", () => {
    expect(partSearchMatch("Read the cart, THE cart!")).toBe("\"read\" OR \"the\" OR \"cart\"");
  });

  it("answers null when the words hold nothing searchable", () => {
    expect(partSearchMatch(undefined)).toBeNull();
    expect(partSearchMatch("!!! ???")).toBeNull();
  });

  it("B-9: keeps every distinct word of a long request, its last word included", () => {
    const words = Array.from({ length: 500 }, (_, index) => `word${index}`);
    const match = partSearchMatch(words.join(" "));
    expect(match?.split(" OR ")).toHaveLength(500);
    expect(match?.endsWith("\"word499\"")).toBe(true);
  });
});
