import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `predictionPolicy.minConfidence`: minimum EWMA confidence required for `speculate_exec`. */
export const predictionPolicyMinConfidenceSetting: SettingDefinition<number> = {
  key: "predictionPolicy.minConfidence",
  schema: z.number().finite().min(0.5).max(1),
  default: 0.85,
  description: "Minimum EWMA confidence required before speculative execution runs an action without a model call.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
