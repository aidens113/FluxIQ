import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `predictionPolicy.allowInExplore`: whether `speculate_exec` stays enabled when run mode is `explore`. */
export const predictionPolicyAllowInExploreSetting: SettingDefinition<boolean> = {
  key: "predictionPolicy.allowInExplore",
  schema: z.boolean(),
  default: false,
  description: "Allow speculative execution during explore runs. When false, explore runs cap prediction at speculate_prep.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
