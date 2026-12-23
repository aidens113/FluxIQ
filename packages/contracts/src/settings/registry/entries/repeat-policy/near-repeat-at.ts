import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.nearRepeatAt`: near-identical action calls on an unchanged view before flagging a near repeat. */
export const repeatPolicyNearRepeatAtSetting: SettingDefinition<number> = {
  key: "repeatPolicy.nearRepeatAt",
  schema: boundedIntSchema(0, 50),
  default: 2,
  description: "Near-identical action calls on an unchanged view before flagging a near repeat (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
