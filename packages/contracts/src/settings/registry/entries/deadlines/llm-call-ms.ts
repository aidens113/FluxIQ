import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.llmCallMs`: the longest one model call may wait; Core's default is `AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS`. */
export const deadlinesLlmCallMsSetting: SettingDefinition<number> = {
  key: "deadlines.llmCallMs",
  schema: boundedIntSchema(1_000, 45_000),
  default: 20_000,
  description: "The longest one model call may take, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
