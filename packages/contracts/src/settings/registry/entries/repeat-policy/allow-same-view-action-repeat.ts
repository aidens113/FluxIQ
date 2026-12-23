import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";

/** `repeatPolicy.allowSameViewActionRepeat`: whether an action may repeat on the same view without refusal. */
export const repeatPolicyAllowSameViewActionRepeatSetting: SettingDefinition<boolean> = {
  key: "repeatPolicy.allowSameViewActionRepeat",
  schema: z.boolean(),
  default: false,
  description: "Allow repeating an action on the same view without triggering the same-view repeat refusal.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
