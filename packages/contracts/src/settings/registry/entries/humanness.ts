import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { humannessSchema } from "../../../humanness/schema/index.ts";

/**
 * `humanness`: the run's level, 0 to 100. Read, highest first, from the run's option, then the
 * task's stored level, then the Flow's, and when nothing set it, from `startingHumanness`;
 * that is `resolveHumanness` (`humanness/resolve.ts`) unchanged.
 */
export const humannessSetting: SettingDefinition<number> = {
  key: "humanness",
  schema: humannessSchema,
  default: undefined,
  derivedDefault: "None: a run nobody set a level for reads 0, the fastest path.",
  description: "How human a run's input looks, from 0 (fastest) to 100. A level stored on a Flow or task beats a starting value.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  fallback: "startingHumanness",
  carrier: "options",
  scopes: ["flow", "task"]
};
