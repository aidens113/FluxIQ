import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `models.keyChoice`: a pointer. Which key serves the workspace stays in the secret-key records. */
export const modelsKeyChoiceSetting: SettingDefinition<never> = {
  key: "models.keyChoice",
  schema: z.never(),
  default: undefined,
  derivedDefault: "The workspace's default model key.",
  description: "Which of the workspace's model keys its runs and its assistant use. Chosen in the panel's Settings, under Model keys.",
  kind: "access",
  layers: ["default", "workspace"],
  merge: "replace",
  carrier: "none",
  record: "secret keys (Settings, Model keys)"
};
