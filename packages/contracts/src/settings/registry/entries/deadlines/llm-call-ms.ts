import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.llmCallMs`: the longest a model may send nothing in one call (any part of its reply starts it again); Core's default is `AUTOMATION_STUDIO_LLM_DEFAULT_TIMEOUT_MS`. */
export const deadlinesLlmCallMsSetting: SettingDefinition<number> = {
  key: "deadlines.llmCallMs",
  schema: boundedIntSchema(1_000, 45_000),
  default: 20_000,
  description: "The longest a model may be silent in one call before it is asked again, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
