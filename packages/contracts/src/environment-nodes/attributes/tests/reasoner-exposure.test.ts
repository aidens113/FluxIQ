import { describe, expect, it } from "vitest";
import { isAttributeExposedToReasoner } from "../index.ts";

describe("isAttributeExposedToReasoner", () => {
  it("defaults to true when exposeToReasoner is omitted and hides only when explicitly false", () => {
    expect(isAttributeExposedToReasoner({})).toBe(true);
    expect(isAttributeExposedToReasoner({ weight: 10 })).toBe(true);
    expect(isAttributeExposedToReasoner({ showToModel: false })).toBe(true);
    expect(isAttributeExposedToReasoner({ exposeToReasoner: true })).toBe(true);
    expect(isAttributeExposedToReasoner({ exposeToReasoner: false })).toBe(false);
    expect(isAttributeExposedToReasoner({ showToModel: true, exposeToReasoner: false })).toBe(false);
  });
});
