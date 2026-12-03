import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.judgeMs`: the longest the judge may take; Core derives it from the per-call deadline (`automationStudioResultVerificationDeadlineMs`). */
export const deadlinesJudgeMsSetting: SettingDefinition<number> = {
  key: "deadlines.judgeMs",
  schema: boundedIntSchema(30_000, 1_800_000),
  default: undefined,
  derivedDefault: "At least 2 minutes, and long enough for every call the judge may make at the per-call deadline plus 30 seconds.",
  description: "The longest the judge may take to check a result, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
