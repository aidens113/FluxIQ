import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { fluxNodeTeacherOnGapModeSchema, type FluxNodeTeacherOnGapMode } from "../option-values/index.ts";

/** `teacherOnGap`: whether symbolic knowledge gaps may escalate to a teacher model; see `FLUXNODE_TEACHER_ON_GAP_MODES`. */
export const teacherOnGapSetting: SettingDefinition<FluxNodeTeacherOnGapMode> = {
  key: "teacherOnGap",
  schema: fluxNodeTeacherOnGapModeSchema,
  default: "auto",
  description: "Teacher escalation on symbolic knowledge gaps: auto escalates narrow gaps within the run purse, and off never calls a teacher model.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
