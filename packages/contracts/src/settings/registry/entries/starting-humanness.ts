import { z } from "zod";
import type { SettingDefinition } from "../../definition.ts";

/**
 * `startingHumanness`: the humanness a run starts from when nothing stored a level: the
 * client's own value (sent as `context.humanness`, its carrier), else the person's stored
 * value, else the workspace's or the server file's.
 */
export const startingHumannessSetting: SettingDefinition<number> = {
  key: "startingHumanness",
  schema: z.number().min(0).max(100),
  default: undefined,
  derivedDefault: "None: humanness stays unset.",
  description: "The humanness a run starts from when no Flow or task has a level of its own.",
  kind: "behaviour",
  layers: ["default", "server", "workspace", "client"],
  merge: "replace",
  carrier: "context",
  scopes: ["person"]
};
