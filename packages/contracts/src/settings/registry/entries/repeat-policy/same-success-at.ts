import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.sameSuccessAt`: consecutive succeeding calls to the same action on an unchanged view before refusing a repeat. */
export const repeatPolicySameSuccessAtSetting: SettingDefinition<number> = {
  key: "repeatPolicy.sameSuccessAt",
  schema: boundedIntSchema(0, 50),
  default: 3,
  description: "Consecutive succeeding calls to the same action on an unchanged view before refusing a repeat (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
