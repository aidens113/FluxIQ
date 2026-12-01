import { describe, expect, it } from "vitest";
import { environmentNodeAttributeCompare, inferEnvironmentNodeCompare } from "../index.ts";

describe("inferEnvironmentNodeCompare", () => {
  it("reads the compare from each kind of value", () => {
    expect(inferEnvironmentNodeCompare("Ledger")).toBe("text");
    expect(inferEnvironmentNodeCompare(["a", "b"])).toBe("set");
    expect(inferEnvironmentNodeCompare({ unit: "cup" })).toBe("pairs");
    expect(inferEnvironmentNodeCompare({ x: 1, y: 2, width: 3, height: 4 })).toBe("bounds");
    expect(inferEnvironmentNodeCompare(7)).toBe("exact");
    expect(inferEnvironmentNodeCompare(false)).toBe("exact");
  });

  it("treats a map that only looks like part of a box as pairs", () => {
    expect(inferEnvironmentNodeCompare({ x: "1", y: "2" })).toBe("pairs");
  });
});

describe("environmentNodeAttributeCompare", () => {
  it("prefers the declared compare and falls back to the inferred one", () => {
    expect(environmentNodeAttributeCompare({ compare: "loose" }, "button")).toBe("loose");
    expect(environmentNodeAttributeCompare({ weight: 2 }, "button")).toBe("text");
    expect(environmentNodeAttributeCompare(undefined, ["a"])).toBe("set");
  });
});
