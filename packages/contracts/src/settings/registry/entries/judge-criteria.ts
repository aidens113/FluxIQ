import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { FLUXNODE_OVERRIDE_LIMITS as LIMIT } from "../../../fluxnode/overrides/limits.ts";
import { overrideTextSchema } from "../schemas/index.ts";

/** `judgeCriteria`: extra things the judge must hold the result to; replaced as a whole. */
export const judgeCriteriaSetting: SettingDefinition<string[]> = {
  key: "judgeCriteria",
  schema: z.array(overrideTextSchema(LIMIT.criterionMax)).max(LIMIT.criteriaMax),
  default: [],
  description: "Extra things the result must meet before the judge passes it, at most 20.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
