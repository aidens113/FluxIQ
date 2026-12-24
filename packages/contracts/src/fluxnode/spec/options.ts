// A FluxNode's options (plan, N4-N7), every one optional. A run request may override
// them; `resolveFluxNodeOptions` fills what neither says with Core's defaults.
//
// Each option is a setting in the registry (`settings/registry/`, carrier `options`): this
// schema is written from those entries' schemas, so the option, the client's settings and the
// server's file are validated by the same declaration. A registry test holds the two equal.

import { z } from "zod";
import {
  budgetCeilingUsdSetting,
  budgetUsdSetting,
  humannessSetting,
  judgeSetting,
  modelSetting,
  modeSetting,
  offlineEngineSetting,
  predictionSetting,
  reasonerSetting,
  recordingsSetting,
  retriesSetting,
  teacherOnGapSetting,
  timeoutMsSetting
} from "../../settings/registry/entries/index.ts";
import { FLUXNODE_DEFAULT_BUDGET_USD, FLUXNODE_MIN_RETRIES, type FluxNodeJudgeMode, type FluxNodePredictionMode, type FluxNodeReasonerMode, type FluxNodeRunMode, type FluxNodeTeacherOnGapMode } from "../../settings/registry/option-values/index.ts";

export { FLUXNODE_DEFAULT_BUDGET_USD, FLUXNODE_JUDGE_MODES, FLUXNODE_MIN_RETRIES, FLUXNODE_PREDICTION_MODES, FLUXNODE_REASONER_MODES, FLUXNODE_RUN_MODES, FLUXNODE_TEACHER_ON_GAP_MODES, fluxNodePredictionModeSchema, fluxNodeReasonerModeSchema, fluxNodeTeacherOnGapModeSchema } from "../../settings/registry/option-values/index.ts";
export type { FluxNodeJudgeMode, FluxNodePredictionMode, FluxNodeReasonerMode, FluxNodeRunMode, FluxNodeTeacherOnGapMode } from "../../settings/registry/option-values/index.ts";

/**
 * - `retries`: retries per step, at least 3, at most 100;
 * - `judge`: see `FLUXNODE_JUDGE_MODES`;
 * - `budgetUsd`: the run's whole allowance in dollars, at least 0; 0 means replay
 *   only, ending at budget out with the best partial result and a resume handle;
 * - `model`: the model id to use, such as "claude-haiku-5-5";
 * - `mode`: see `FLUXNODE_RUN_MODES`;
 * - `timeoutMs`: the longest the run may take, at most 7 days;
 * - `humanness`: an integer 0 to 100, how human the run's input looks; 0 (the default) is today's path;
 * - `recordings`: whether the run keeps recordings of its explorations; default true;
 * - `offlineEngine`: whether the offline engine checks drafts against those recordings; default true;
 * - `prediction`: see `FLUXNODE_PREDICTION_MODES`; default `"off"`;
 * - `reasoner`: see `FLUXNODE_REASONER_MODES`; default `"llm"`;
 * - `teacherOnGap`: see `FLUXNODE_TEACHER_ON_GAP_MODES`; default `"auto"`;
 * - `budgetCeilingUsd`: a ceiling on the purse in dollars; the lowest any layer sets holds the
 *   purse at or under it (settings plan, E1). Not read by a run until its readers move (E5).
 */
export const fluxNodeOptionsSchema = z
  .object({
    retries: retriesSetting.schema,
    judge: judgeSetting.schema,
    budgetUsd: budgetUsdSetting.schema,
    model: modelSetting.schema,
    mode: modeSetting.schema,
    timeoutMs: timeoutMsSetting.schema,
    humanness: humannessSetting.schema,
    recordings: recordingsSetting.schema,
    offlineEngine: offlineEngineSetting.schema,
    prediction: predictionSetting.schema,
    reasoner: reasonerSetting.schema,
    teacherOnGap: teacherOnGapSetting.schema,
    budgetCeilingUsd: budgetCeilingUsdSetting.schema
  })
  .partial()
  .strict();

export type FluxNodeOptions = z.infer<typeof fluxNodeOptionsSchema>;

/** Every option settled: `model` and `timeoutMs` stay absent when nothing set them. */
export type FluxNodeResolvedOptions = {
  retries: number;
  judge: FluxNodeJudgeMode;
  budgetUsd: number;
  mode: FluxNodeRunMode;
  model?: string;
  timeoutMs?: number;
  humanness?: number;
  recordings: boolean;
  offlineEngine: boolean;
  prediction: FluxNodePredictionMode;
  reasoner?: FluxNodeReasonerMode;
  teacherOnGap?: FluxNodeTeacherOnGapMode;
};

/**
 * The run's options from two layers only: each override wins over the declaration, and Core's
 * defaults fill the rest. `resolveSettings` replaces it once its callers move (settings plan, E4).
 */
export function resolveFluxNodeOptions(declared: FluxNodeOptions | undefined, overrides: FluxNodeOptions | undefined): FluxNodeResolvedOptions {
  const resolved: FluxNodeResolvedOptions = {
    retries: Math.max(FLUXNODE_MIN_RETRIES, overrides?.retries ?? declared?.retries ?? FLUXNODE_MIN_RETRIES),
    judge: overrides?.judge ?? declared?.judge ?? "auto",
    budgetUsd: overrides?.budgetUsd ?? declared?.budgetUsd ?? FLUXNODE_DEFAULT_BUDGET_USD,
    mode: overrides?.mode ?? declared?.mode ?? "auto",
    recordings: overrides?.recordings ?? declared?.recordings ?? true,
    offlineEngine: overrides?.offlineEngine ?? declared?.offlineEngine ?? true,
    prediction: overrides?.prediction ?? declared?.prediction ?? "off"
  };
  const model = overrides?.model ?? declared?.model;
  if (model !== undefined) resolved.model = model;
  const timeoutMs = overrides?.timeoutMs ?? declared?.timeoutMs;
  if (timeoutMs !== undefined) resolved.timeoutMs = timeoutMs;
  const humanness = overrides?.humanness ?? declared?.humanness;
  if (humanness !== undefined) resolved.humanness = humanness;
  const reasoner = overrides?.reasoner ?? declared?.reasoner;
  if (reasoner !== undefined) resolved.reasoner = reasoner;
  const teacherOnGap = overrides?.teacherOnGap ?? declared?.teacherOnGap;
  if (teacherOnGap !== undefined) resolved.teacherOnGap = teacherOnGap;
  return resolved;
}
