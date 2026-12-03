import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";

/**
 * `budgetCeilingUsd`: a ceiling on the purse; the lowest value any layer sets wins. A Flow's
 * chosen limit is its value at the project layer's Flow scope, and the server's test ceiling is
 * its value at the server layer. The purse is `min(budgetUsd, budgetCeilingUsd)`.
 */
export const budgetCeilingUsdSetting: SettingDefinition<number> = {
  key: "budgetCeilingUsd",
  schema: z.number().finite().nonnegative().max(100_000),
  default: undefined,
  derivedDefault: "None: only budgetUsd holds the purse.",
  description: "A limit no run may spend past, in dollars. When several places set one, the lowest holds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "lowest",
  carrier: "options",
  scopes: ["flow"]
};
