import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.sameActAt`: consecutive calls to the same act before flagging a repeated-act stall. */
export const repeatPolicySameActAtSetting: SettingDefinition<number> = {
  key: "repeatPolicy.sameActAt",
  schema: boundedIntSchema(0, 50),
  default: 2,
  description: "Consecutive calls to the same act before flagging a repeated-act stall (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
