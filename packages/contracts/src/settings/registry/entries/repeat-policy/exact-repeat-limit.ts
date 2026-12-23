import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.exactRepeatLimit`: consecutive identical action calls permitted before refusing an exact repeat. */
export const repeatPolicyExactRepeatLimitSetting: SettingDefinition<number> = {
  key: "repeatPolicy.exactRepeatLimit",
  schema: boundedIntSchema(0, 50),
  default: 1,
  description: "Consecutive identical action calls permitted before refusing an exact repeat (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
