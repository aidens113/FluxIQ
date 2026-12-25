import { describe, expect, it } from "vitest";
import {
  DEPTH_BUCKETS,
  DISTANCE_BUCKETS,
  NODE_AGENCY_KINDS,
  QUALITATIVE_DIRECTIONS,
  REFERENCE_FRAME_KINDS,
  depthBucketSchema,
  distanceBucketSchema,
  nodeAgencyKindSchema,
  qualitativeDirectionSchema,
  referenceFrameKindSchema,
  referenceFrameSchema,
  spatialExtentSchema,
  spatialVectorSchema
} from "../index.ts";

describe("spatial contracts", () => {
  it("validates reference frames, node agency kinds, and qualitative spatial buckets", () => {
    for (const kind of REFERENCE_FRAME_KINDS) {
      expect(referenceFrameKindSchema.parse(kind)).toBe(kind);
    }
    for (const agency of NODE_AGENCY_KINDS) {
      expect(nodeAgencyKindSchema.parse(agency)).toBe(agency);
    }
    for (const direction of QUALITATIVE_DIRECTIONS) {
      expect(qualitativeDirectionSchema.parse(direction)).toBe(direction);
    }
    for (const depth of DEPTH_BUCKETS) {
      expect(depthBucketSchema.parse(depth)).toBe(depth);
    }
    for (const distance of DISTANCE_BUCKETS) {
      expect(distanceBucketSchema.parse(distance)).toBe(distance);
    }

    const frame = referenceFrameSchema.parse({
      frameId: "frame.node.carrier",
      kind: "attached_to_node",
      anchorNodeId: "n1234"
    });
    expect(frame.anchorNodeId).toBe("n1234");
    expect(referenceFrameKindSchema.safeParse("absolute_display").success).toBe(false);
    expect(nodeAgencyKindSchema.safeParse("static_graphic").success).toBe(false);
  });

  it("validates dimension-agnostic spatial vectors and rejects non-finite or empty components", () => {
    const vec2 = spatialVectorSchema.parse({
      kind: "spatial_vector",
      components: [1.5, -2.25],
      unit: "meter",
      frameId: "frame.world"
    });
    expect(vec2.components).toEqual([1.5, -2.25]);

    const vec3 = spatialVectorSchema.parse({
      kind: "spatial_vector",
      components: [0, 3.1, 9.8],
      unit: "meter",
      frameId: "frame.observer"
    });
    expect(vec3.components).toHaveLength(3);

    expect(
      spatialVectorSchema.safeParse({
        kind: "spatial_vector",
        components: [],
        unit: "meter",
        frameId: "frame.world"
      }).success
    ).toBe(false);

    expect(
      spatialVectorSchema.safeParse({
        kind: "spatial_vector",
        components: [1, Number.NaN],
        unit: "meter",
        frameId: "frame.world"
      }).success
    ).toBe(false);
  });

  it("validates spatial extents and rejects mismatched dimensions or inverted bounds", () => {
    const extent = spatialExtentSchema.parse({
      kind: "spatial_extent",
      min: [0, 0, -1],
      max: [10, 5, 2],
      unit: "meter",
      frameId: "frame.world"
    });
    expect(extent.max).toEqual([10, 5, 2]);

    expect(
      spatialExtentSchema.safeParse({
        kind: "spatial_extent",
        min: [0, 0],
        max: [10, 5, 2],
        unit: "meter",
        frameId: "frame.world"
      }).success
    ).toBe(false);

    expect(
      spatialExtentSchema.safeParse({
        kind: "spatial_extent",
        min: [5, 0],
        max: [2, 4],
        unit: "meter",
        frameId: "frame.world"
      }).success
    ).toBe(false);
  });
});
