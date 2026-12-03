import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { FLUXNODE_DEFAULT_BUDGET_USD } from "../option-values/index.ts";

/** `budgetUsd`: the run's whole allowance in dollars; 0 means replay only. `budgetCeilingUsd` may hold it lower. */
export const budgetUsdSetting: SettingDefinition<number> = {
  key: "budgetUsd",
  schema: z.number().finite().nonnegative().max(100_000),
  default: FLUXNODE_DEFAULT_BUDGET_USD,
  description: "The most a run may spend on model calls, in dollars. 0 means it only replays its saved Flow.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
