import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { modelIdSchema } from "../schemas/index.ts";

/** `model`: the model id a run starts on. */
export const modelSetting: SettingDefinition<string> = {
  key: "model",
  schema: modelIdSchema,
  default: undefined,
  derivedDefault: "The server's default model, else the default of the model key's provider. A task keeps the model it first ran on.",
  description: "The model a run uses, such as claude-haiku-5-5.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
