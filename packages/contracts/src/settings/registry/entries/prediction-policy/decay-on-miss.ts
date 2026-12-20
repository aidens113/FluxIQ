import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `predictionPolicy.decayOnMiss`: multiplicative penalty on a speculative miss or unexpected post-state. */
export const predictionPolicyDecayOnMissSetting: SettingDefinition<number> = {
  key: "predictionPolicy.decayOnMiss",
  schema: z.number().finite().min(0.1).max(0.95),
  default: 0.5,
  description: "Multiplicative confidence decay applied when a speculative action misses or reaches an unexpected state.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
