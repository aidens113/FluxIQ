import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { modelIdSchema } from "../../schemas/index.ts";

/** `models.judge`: a model id for the judge role. */
export const modelsJudgeSetting: SettingDefinition<string> = {
  key: "models.judge",
  schema: modelIdSchema,
  default: undefined,
  derivedDefault: "The run's model (this role reads no override today).",
  description: "The model for the judge role. Not read yet: that role uses the run's model.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
