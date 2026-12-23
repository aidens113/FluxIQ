import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.noProgressWindow`: consecutive steps without view or state progress before flagging a stall. */
export const repeatPolicyNoProgressWindowSetting: SettingDefinition<number> = {
  key: "repeatPolicy.noProgressWindow",
  schema: boundedIntSchema(0, 200),
  default: 12,
  description: "Consecutive steps without view or state progress before flagging a no-progress stall (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
