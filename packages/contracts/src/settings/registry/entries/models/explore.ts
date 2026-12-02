import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { modelIdSchema } from "../../schemas/index.ts";

/** `models.explore`: a model id for the explore role. */
export const modelsExploreSetting: SettingDefinition<string> = {
  key: "models.explore",
  schema: modelIdSchema,
  default: undefined,
  derivedDefault: "The run's model.",
  description: "The model for exploring and building; absent, the run's model.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
