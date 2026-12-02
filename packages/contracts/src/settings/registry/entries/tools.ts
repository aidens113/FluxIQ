import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import type { FluxNodeTextOverride } from "../../../fluxnode/overrides/index.ts";
import { FLUXNODE_OVERRIDE_LIMITS as LIMIT } from "../../../fluxnode/overrides/limits.ts";
import { textOverridesSchema } from "../schemas/index.ts";

/** `tools`: by tool id, extra or replacement words for the tool's description; merged by id like `prompts`. */
export const toolsSetting: SettingDefinition<Record<string, FluxNodeTextOverride>> = {
  key: "tools",
  schema: textOverridesSchema(LIMIT.toolAppendMax, LIMIT.toolReplaceMax),
  default: {},
  description: "Extra or replacement words for how a tool is described to the model, by tool id.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "entries",
  carrier: "overrides"
};
