// The strict shape of overrides, before the named refusals. Internal to this directory.
//
// Each leaf is a setting in the registry (`settings/registry/`, carrier `overrides`), and this
// shape is written from those entries' schemas, keeping every field's name, nesting, bounds and
// messages. A registry test holds the shape's leaves and the registry's override keys equal.

import { z } from "zod";
import {
  deadlinesActionTimeoutMsSetting,
  deadlinesJudgeMsSetting,
  deadlinesLlmCallMsSetting,
  deadlinesModelSilenceBaseMsSetting,
  deadlinesModelSilenceCapMsSetting,
  deadlinesPersonWaitMsSetting,
  judgeCriteriaSetting,
  modelsExploreSetting,
  modelsJudgeSetting,
  modelsRepairSetting,
  paceMinStepGapMsSetting,
  predictionPolicyAllowInExploreSetting,
  predictionPolicyDecayOnMissSetting,
  predictionPolicyEwmaAlphaSetting,
  predictionPolicyMaxEntriesSetting,
  predictionPolicyMinConfidenceSetting,
  predictionPolicyMinObservationsSetting,
  predictionPolicyPrepMinConfidenceSetting,
  predictionPolicyTtlMsSetting,
  promptsSetting,
  repeatPolicyAllowSameViewActionRepeatSetting,
  repeatPolicyExactRepeatLimitSetting,
  repeatPolicyModeSetting,
  repeatPolicyNearRepeatAtSetting,
  repeatPolicyNoProgressWindowSetting,
  repeatPolicyRefusalsBeforeChangeSetting,
  repeatPolicySameActAtSetting,
  repeatPolicySameSuccessAtSetting,
  repeatPolicySingleCycleAtSetting,
  retryWaitsBackoffMsSetting,
  retryWaitsPerNodeMsSetting,
  retryWaitsPerRunMsSetting,
  toolsSetting
} from "../../settings/registry/entries/index.ts";

export const fluxNodeOverridesShape = z
  .object({
    prompts: promptsSetting.schema,
    judgeCriteria: judgeCriteriaSetting.schema,
    tools: toolsSetting.schema,
    models: z.object({ explore: modelsExploreSetting.schema, judge: modelsJudgeSetting.schema, repair: modelsRepairSetting.schema }).partial().strict(),
    deadlines: z
      .object({
        llmCallMs: deadlinesLlmCallMsSetting.schema,
        actionTimeoutMs: deadlinesActionTimeoutMsSetting.schema,
        judgeMs: deadlinesJudgeMsSetting.schema,
        personWaitMs: deadlinesPersonWaitMsSetting.schema,
        modelSilence: z.object({ baseMs: deadlinesModelSilenceBaseMsSetting.schema, capMs: deadlinesModelSilenceCapMsSetting.schema }).partial().strict()
      })
      .partial()
      .strict(),
    retryWaits: z.object({ backoffMs: retryWaitsBackoffMsSetting.schema, perNodeMs: retryWaitsPerNodeMsSetting.schema, perRunMs: retryWaitsPerRunMsSetting.schema }).partial().strict(),
    pace: z.object({ minStepGapMs: paceMinStepGapMsSetting.schema }).partial().strict(),
    predictionPolicy: z
      .object({
        minConfidence: predictionPolicyMinConfidenceSetting.schema,
        minObservations: predictionPolicyMinObservationsSetting.schema,
        ewmaAlpha: predictionPolicyEwmaAlphaSetting.schema,
        decayOnMiss: predictionPolicyDecayOnMissSetting.schema,
        prepMinConfidence: predictionPolicyPrepMinConfidenceSetting.schema,
        maxEntries: predictionPolicyMaxEntriesSetting.schema,
        ttlMs: predictionPolicyTtlMsSetting.schema,
        allowInExplore: predictionPolicyAllowInExploreSetting.schema
      })
      .partial()
      .strict(),
    repeatPolicy: z
      .object({
        mode: repeatPolicyModeSetting.schema,
        exactRepeatLimit: repeatPolicyExactRepeatLimitSetting.schema,
        nearRepeatAt: repeatPolicyNearRepeatAtSetting.schema,
        sameSuccessAt: repeatPolicySameSuccessAtSetting.schema,
        sameActAt: repeatPolicySameActAtSetting.schema,
        singleCycleAt: repeatPolicySingleCycleAtSetting.schema,
        noProgressWindow: repeatPolicyNoProgressWindowSetting.schema,
        refusalsBeforeChange: repeatPolicyRefusalsBeforeChangeSetting.schema,
        allowSameViewActionRepeat: repeatPolicyAllowSameViewActionRepeatSetting.schema
      })
      .partial()
      .strict()
  })
  .partial()
  .strict();
