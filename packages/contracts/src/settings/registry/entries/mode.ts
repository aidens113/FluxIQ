import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { FLUXNODE_RUN_MODES, type FluxNodeRunMode } from "../option-values/index.ts";

/** `mode`: how a run starts; see `FLUXNODE_RUN_MODES`. */
export const modeSetting: SettingDefinition<FluxNodeRunMode> = {
  key: "mode",
  schema: z.enum(FLUXNODE_RUN_MODES),
  default: "auto",
  description: "How a run starts: auto replays the saved Flow and repairs it, explore starts fresh.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
