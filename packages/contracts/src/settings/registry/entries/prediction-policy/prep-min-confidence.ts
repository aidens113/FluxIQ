import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `predictionPolicy.prepMinConfidence`: minimum confidence required to emit advisory prepare hints. */
export const predictionPolicyPrepMinConfidenceSetting: SettingDefinition<number> = {
  key: "predictionPolicy.prepMinConfidence",
  schema: z.number().finite().min(0.1).max(1),
  default: 0.4,
  description: "Minimum confidence required before emitting a non-blocking prepare hint in speculate_prep mode.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
