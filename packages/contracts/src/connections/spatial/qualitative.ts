import { z } from "zod";

export const QUALITATIVE_DIRECTIONS = [
  "forward",
  "backward",
  "left",
  "right",
  "above",
  "below",
  "aligned"
] as const;

/** Coarse relative direction between two environment nodes in a shared reference frame. */
export const qualitativeDirectionSchema = z.enum(QUALITATIVE_DIRECTIONS);

export type QualitativeDirection = z.infer<typeof qualitativeDirectionSchema>;

export const DEPTH_BUCKETS = ["contact", "near", "mid", "far", "background"] as const;

/** Coarse depth stratum of an environment node relative to the observer frame. */
export const depthBucketSchema = z.enum(DEPTH_BUCKETS);

export type DepthBucket = z.infer<typeof depthBucketSchema>;

export const DISTANCE_BUCKETS = ["contact", "adjacent", "near", "mid", "far"] as const;

/** Coarse qualitative separation between two environment nodes. */
export const distanceBucketSchema = z.enum(DISTANCE_BUCKETS);

export type DistanceBucket = z.infer<typeof distanceBucketSchema>;
