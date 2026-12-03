import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `models.keys`: a pointer. Which model keys a workspace holds are secret-key records, not values. */
export const modelsKeysSetting: SettingDefinition<never> = {
  key: "models.keys",
  schema: z.never(),
  default: undefined,
  derivedDefault: "None until a person adds one.",
  description: "The model keys a workspace holds. Added and removed in the panel's Settings, under Model keys.",
  kind: "access",
  layers: ["default", "workspace"],
  merge: "replace",
  carrier: "none",
  record: "secret keys (Settings, Model keys)"
};
