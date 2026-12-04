import { describe, expect, it } from "vitest";
import { authoringUniqueKeys } from "../../../keys.ts";

describe("keys made distinct", () => {
  it("t1131 finding 16: always reaches a free key, however the candidates collide", () => {
    expect(authoringUniqueKeys(["a", "a", "a"])).toEqual(["a", "a-2", "a-3"]);
    // A written key that looks like a numbered one used to send the numbering round for ever.
    expect(authoringUniqueKeys(["a", "a-2", "a", "a"])).toEqual(["a", "a-2", "a-3", "a-4"]);
    const long = "k".repeat(80);
    const keys = authoringUniqueKeys([long, long, long]);
    expect(new Set(keys).size).toBe(3);
    expect(keys.every((key) => key.length <= 80)).toBe(true);
    expect(authoringUniqueKeys(["x".repeat(64), "x".repeat(64)]).map((key) => key.length)).toEqual([64, 64]);
  });
});
