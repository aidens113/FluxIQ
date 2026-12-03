import { z } from "zod";
import type { SettingDefinition } from "../../definition.ts";

/** `assistant.allowanceUsd`: what one panel assistant message may spend; it belongs to no run. */
export const assistantAllowanceUsdSetting: SettingDefinition<number> = {
  key: "assistant.allowanceUsd",
  schema: z.number().finite().nonnegative(),
  default: 0.5,
  description: "The most one message to the panel's assistant may spend on model calls, in dollars.",
  kind: "behaviour",
  layers: ["default", "server", "workspace"],
  merge: "replace",
  carrier: "none"
};
