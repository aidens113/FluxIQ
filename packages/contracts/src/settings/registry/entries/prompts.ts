import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import type { FluxNodeTextOverride } from "../../../fluxnode/overrides/index.ts";
import { FLUXNODE_OVERRIDE_LIMITS as LIMIT } from "../../../fluxnode/overrides/limits.ts";
import { textOverridesSchema } from "../schemas/index.ts";

/**
 * `prompts`: by prompt section id, append to or replace a section's text. Merged by id: a higher
 * layer's entry replaces a lower one whole, and `{ mode: "default" }` drops it. The named refusals
 * (locked and append-only sections, safety words) are `fluxNodeOverridesSchema`'s.
 */
export const promptsSetting: SettingDefinition<Record<string, FluxNodeTextOverride>> = {
  key: "prompts",
  schema: textOverridesSchema(LIMIT.promptAppendMax, LIMIT.promptReplaceMax),
  default: {},
  description: "Extra or replacement words for the sections of Core's instructions to the model, by section id.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "entries",
  carrier: "overrides"
};
