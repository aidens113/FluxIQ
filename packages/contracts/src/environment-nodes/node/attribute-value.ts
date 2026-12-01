import type { EnvironmentNodeBounds } from "./bounds.ts";

/** One piece of data on an environment node. Whether the model sees it, and how much it counts toward identity, is the environment definition's call. */
export type EnvironmentNodeAttributeValue =
  | string
  | number
  | boolean
  | readonly string[]
  | Readonly<Record<string, string>>
  | EnvironmentNodeBounds;
