import { describe, expect, it } from "vitest";
import { modelMessageText } from "../index.ts";

describe("model human message boundary", () => {
  it("normalizes whitespace and model punctuation without changing supplied source values", () => {
    const source = { summary: " I will try again  —\n the first attempt failed. ", data: "User value — preserved" };
    const original = structuredClone(source);
    expect(modelMessageText(source.summary)).toBe("I will try again, the first attempt failed.");
    expect(source).toEqual(original);
    expect(source.data).toBe("User value — preserved");
  });

  it("withholds private keys and hides the same long token runs as the existing activity screen", () => {
    expect(modelMessageText("-----BEGIN PRIVATE KEY----- secret")).toBeUndefined();
    expect(modelMessageText("The reference abcdef12345678901234567890 changed.")).toBe("The reference … changed.");
    expect(modelMessageText(undefined)).toBeUndefined();
    expect(modelMessageText(" \n ")).toBeUndefined();
  });
});
