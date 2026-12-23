import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { fluxNodeRepeatPolicyModeSchema, type FluxNodeRepeatPolicyMode } from "../../option-values/index.ts";

/** `repeatPolicy.mode`: how repeat-action loop guards behave during a run. */
export const repeatPolicyModeSetting: SettingDefinition<FluxNodeRepeatPolicyMode> = {
  key: "repeatPolicy.mode",
  schema: fluxNodeRepeatPolicyModeSchema,
  default: "strict",
  description: "How repeat-action loop guards behave during a run (strict, relaxed, or off).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
