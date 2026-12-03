import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `server.modelProvidersEnabled`: whether this server may call model providers at all. */
export const serverModelProvidersEnabledSetting: SettingDefinition<boolean> = {
  key: "server.modelProvidersEnabled",
  schema: z.boolean(),
  default: true,
  description: "Whether this server may call model providers at all.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
