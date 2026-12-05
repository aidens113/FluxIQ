import { describe, expect, it } from "vitest";
import { isEnvironmentNodeAttributeShown } from "../index.ts";

describe("isEnvironmentNodeAttributeShown", () => {
  it("defaults to true when showToModel is omitted and hides only when explicitly false", () => {
    expect(isEnvironmentNodeAttributeShown({})).toBe(true);
    expect(isEnvironmentNodeAttributeShown({ weight: 10 })).toBe(true);
    expect(isEnvironmentNodeAttributeShown({ showToModel: true })).toBe(true);
    expect(isEnvironmentNodeAttributeShown({ showToModel: false })).toBe(false);
  });
});
