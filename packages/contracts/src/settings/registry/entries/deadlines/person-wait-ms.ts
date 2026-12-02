import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.personWaitMs`: the longest a run waits for a person's answer; Core's default is 10 minutes. */
export const deadlinesPersonWaitMsSetting: SettingDefinition<number> = {
  key: "deadlines.personWaitMs",
  schema: boundedIntSchema(1_000, 7 * 86_400_000),
  default: 600_000,
  description: "How long a run waits for a person's answer, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
