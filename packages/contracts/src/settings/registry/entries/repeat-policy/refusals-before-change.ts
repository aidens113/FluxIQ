import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.refusalsBeforeChange`: repeat-guard refusals before requiring a change of approach. */
export const repeatPolicyRefusalsBeforeChangeSetting: SettingDefinition<number> = {
  key: "repeatPolicy.refusalsBeforeChange",
  schema: boundedIntSchema(0, 50),
  default: 3,
  description: "Repeat-guard refusals before requiring a change of approach (0 disables this threshold).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
