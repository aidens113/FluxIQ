import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { modelIdSchema } from "../../schemas/index.ts";

/** `models.repair`: a model id for the repair role. */
export const modelsRepairSetting: SettingDefinition<string> = {
  key: "models.repair",
  schema: modelIdSchema,
  default: undefined,
  derivedDefault: "The run's model (this role reads no override today).",
  description: "The model for the repair role. Not read yet: that role uses the run's model.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
