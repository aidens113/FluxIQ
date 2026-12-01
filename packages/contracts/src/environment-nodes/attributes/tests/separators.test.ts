import { describe, expect, it } from "vitest";
import { environmentNodeAttributesSchema } from "../index.ts";

describe("an attribute's path separators", () => {
  it("are an optional string on the declaration", () => {
    expect(environmentNodeAttributesSchema.safeParse({ route: { weight: 2, compare: "path", separators: "/>:" } }).success).toBe(true);
    expect(environmentNodeAttributesSchema.safeParse({ route: { compare: "path", separators: "" } }).success).toBe(true);
    expect(environmentNodeAttributesSchema.safeParse({ route: { compare: "path" } }).success).toBe(true);
  });

  it("keep their value through parsing", () => {
    const parsed = environmentNodeAttributesSchema.parse({ route: { compare: "path", separators: "/>:" } });
    expect(parsed.route?.separators).toBe("/>:");
  });

  it("are refused when not text", () => {
    expect(environmentNodeAttributesSchema.safeParse({ route: { separators: ["/"] } }).success).toBe(false);
    expect(environmentNodeAttributesSchema.safeParse({ route: { separators: 7 } }).success).toBe(false);
  });
});
