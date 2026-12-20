import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `predictionPolicy.ewmaAlpha`: learning rate for hit and override EWMA confidence updates. */
export const predictionPolicyEwmaAlphaSetting: SettingDefinition<number> = {
  key: "predictionPolicy.ewmaAlpha",
  schema: z.number().finite().min(0.05).max(1),
  default: 0.25,
  description: "Learning rate applied to hit and override EWMA confidence updates.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
