import { expect, it } from "vitest";
import { bucketOverlaps } from "../bucket-overlaps";

it("splits a span over the aligned intervals it touches", () => {
  expect(bucketOverlaps(250, 700, 300)).toEqual([{ startMs: 0, overlapMs: 50 }, { startMs: 300, overlapMs: 300 }, { startMs: 600, overlapMs: 100 }]);
  expect(bucketOverlaps(300, 600, 300)).toEqual([{ startMs: 300, overlapMs: 300 }]);
  expect(bucketOverlaps(5, 5, 300)).toEqual([]);
});
