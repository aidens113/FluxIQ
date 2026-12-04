import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.judgeMs`: the longest the judge may take before it asks nothing more (a reply still arriving is read to its end); Core derives it from the per-call deadline (`automationStudioResultVerificationDeadlineMs`). */
export const deadlinesJudgeMsSetting: SettingDefinition<number> = {
  key: "deadlines.judgeMs",
  schema: boundedIntSchema(30_000, 1_800_000),
  default: undefined,
  derivedDefault: "At least 2 minutes, and long enough for every call the judge may make at the per-call deadline plus 30 seconds.",
  description: "How long the judge may go on asking while it checks a result, in milliseconds. A reply that is still arriving is always read to its end.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
