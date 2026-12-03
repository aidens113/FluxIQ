import { z } from "zod";
import { SETTINGS_ACCESS_LAYERS } from "../../access-layers.ts";
import type { SettingDefinition } from "../../definition.ts";

/** The values of `permissions.askAtStart`. */
type AskAtStart = "when-asked" | "always";

/**
 * `permissions.askAtStart`: `when-asked` (today's behaviour: the one permission question at the
 * start is asked when the run's context says `confirmActs: "at_start"`, as the chat always does)
 * or `always`, so every run asks. A client may still ask; it can never lower `always`.
 */
export const permissionsAskAtStartSetting: SettingDefinition<AskAtStart> = {
  key: "permissions.askAtStart",
  schema: z.enum(["when-asked", "always"]),
  default: "when-asked",
  description: "Whether every run asks its one permission question when it starts (always), or only when the request asks for it (when-asked).",
  kind: "access",
  layers: SETTINGS_ACCESS_LAYERS,
  merge: "replace",
  carrier: "none"
};
