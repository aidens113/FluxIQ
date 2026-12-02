// Every domain, build and key names a path segment of its own: no two names
// share one, whatever a file system folds, and none is too long for one (t1124).

import { describe, expect, it } from "vitest";
import { automationStudioDomainBuildStateSegment as segment } from "../segment.ts";

describe("a build state path segment", () => {
  it("writes out what folding or a file system would merge, so no two names give one segment", () => {
    const names = ["shelf", "Shelf", "SHELF", "a.b", "a:b", "a_b", "a-b", "A_b", "a_0", "a.0", "build.1", "Build.1", "x_1", "x:"];
    const segments = names.map(segment);
    expect(new Set(segments.map((written) => written.toLowerCase())).size).toBe(names.length);
    for (const written of segments) expect(written).toMatch(/^[a-z0-9_-]+$/u);
    expect(segment("build.1")).toBe("build_01");
    expect(segment("web.printed-handles")).toBe("web_0printed-handles");
  });

  it("names a long name by its hash, apart from every written one", () => {
    const long = `${"A".repeat(120)}.${"b".repeat(79)}`;
    const other = `${"A".repeat(120)}.${"b".repeat(78)}c`;
    expect(segment(long)).toMatch(/^_3[0-9a-f]{32}$/u);
    expect(segment(long)).not.toBe(segment(other));
    expect(segment("x".repeat(48))).toBe("x".repeat(48));
    expect(segment("x".repeat(49))).toMatch(/^_3/u);
  });

  it("refuses a name outside the formats rather than writing it", () => {
    expect(() => segment("../up")).toThrow(/segment_unwritable/u);
  });
});
