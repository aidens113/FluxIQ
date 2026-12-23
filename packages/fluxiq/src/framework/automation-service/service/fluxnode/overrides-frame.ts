// The overrides frame and resolved settings helpers a FluxNode run sets around its attempt (W3, t899,
// settings plan E4): gathers caller layers (client, FluxNode, run), extracts `FluxNodeResolvedOptions`
// and `FluxNodeResolvedOverrides` from `ResolvedSettings`, projects `AutomationStudioRunOverrides` (while
// engine readers still use `run-overrides/`, until E5), and formats `FluxNodeRunSettings` provenance
// without raw prompt, tool, or judge-criteria text.

import { createHash } from "node:crypto";
import {
  FLUXNODE_DEFAULT_BUDGET_USD,
  FLUXNODE_MIN_RETRIES,
  canonicalJson,
  type FluxNodeJudgeMode,
  type FluxNodeOptions,
  type FluxNodeOverrides,
  type FluxNodePredictionMode,
  type FluxNodeResolvedOptions,
  type FluxNodeResolvedOverrides,
  type FluxNodeRunContext as FluxNodeRunRequestContext,
  type FluxNodeRunMode,
  type FluxNodeRunSetting,
  type FluxNodeRunSettings,
  type FluxNodeSpec
} from "@fluxiq/contracts/fluxnode";
import { SETTINGS_REGISTRY, flattenSettingsValues, type ResolvedSettings, type SettingsFlatValues } from "@fluxiq/contracts/settings";
import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import type { SettingsCallerLayers } from "../../../settings/index.ts";

const OVERRIDE_KEYS = SETTINGS_REGISTRY.filter((definition) => definition.carrier === "overrides").map((definition) => definition.key);

const filled = (group: object): boolean => Object.values(group).some((value) => value !== undefined);

/** The group with its absent leaves left out rather than present as `undefined`, at any depth (the frame's fields are exact). */
const defined = <K extends keyof AutomationStudioRunOverrides>(group: object): NonNullable<AutomationStudioRunOverrides[K]> =>
  JSON.parse(JSON.stringify(group)) as NonNullable<AutomationStudioRunOverrides[K]>;

export function fluxNodeRunOverridesFrame(resolved: FluxNodeResolvedOverrides, retries: number, digest: string | undefined): AutomationStudioRunOverrides {
  return {
    nodeAttempts: retries + 1,
    ...(filled(resolved.retryWaits) ? { retryWaits: defined<"retryWaits">(resolved.retryWaits) } : {}),
    ...(filled(resolved.deadlines) ? { deadlines: defined<"deadlines">(resolved.deadlines) } : {}),
    ...(Object.keys(resolved.prompts).length ? { prompts: resolved.prompts } : {}),
    ...(Object.keys(resolved.tools).length ? { tools: resolved.tools } : {}),
    ...(resolved.judgeCriteria.length ? { judgeCriteria: resolved.judgeCriteria } : {}),
    ...(filled(resolved.models) ? { models: defined<"models">(resolved.models) } : {}),
    ...(filled(resolved.pace) ? { pace: defined<"pace">(resolved.pace) } : {}),
    ...(digest === undefined ? {} : { digest })
  };
}

/** The client, FluxNode and run layers a FluxNode run places in `SettingsCallerFrame`. */
export function fluxNodeCallerSettingsLayers(input: {
  context?: FluxNodeRunRequestContext | undefined;
  spec?: Pick<FluxNodeSpec, "options" | "overrides"> | undefined;
  run?: { options?: FluxNodeOptions | undefined; overrides?: FluxNodeOverrides | undefined } | undefined;
}): SettingsCallerLayers {
  const client = clientLayerValues(input.context);
  const fluxnode = flatLayerValues(input.spec?.options, input.spec?.overrides);
  const run = flatLayerValues(input.run?.options, input.run?.overrides);
  return {
    ...(client === undefined ? {} : { client: { values: client } }),
    ...(fluxnode === undefined ? {} : { fluxnode: { values: fluxnode } }),
    ...(run === undefined ? {} : { run: { values: run } })
  };
}

function clientLayerValues(context: FluxNodeRunRequestContext | undefined): SettingsFlatValues | undefined {
  if (!context) return undefined;
  const nested: Record<string, unknown> = { ...(context.clientSettings ?? {}) };
  const humanness = context.humanness ?? context.clientSettings?.startingHumanness;
  if (humanness !== undefined) nested.startingHumanness = humanness;
  return flattenNonEmpty(nested);
}

function flatLayerValues(options: FluxNodeOptions | undefined, overrides: FluxNodeOverrides | undefined): SettingsFlatValues | undefined {
  if (options === undefined && overrides === undefined) return undefined;
  return flattenNonEmpty({ ...(options ?? {}), ...(overrides ?? {}) });
}

function flattenNonEmpty(nested: Record<string, unknown>): SettingsFlatValues | undefined {
  const { values } = flattenSettingsValues(SETTINGS_REGISTRY, nested);
  const kept = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/** Extracts FluxNode options and explicit (non-default) overrides from `ResolvedSettings`. */
export function fluxNodeResolvedSettingsView(
  resolved: ResolvedSettings,
  rawInputs?: { specOverrides?: FluxNodeOverrides | undefined; runOverrides?: FluxNodeOverrides | undefined }
): { options: FluxNodeResolvedOptions; rawRetries: number; overrides: FluxNodeResolvedOverrides; hasOverrides: boolean } {
  const rawRetries = typeof resolved["retries"]?.value === "number" ? resolved["retries"].value : FLUXNODE_MIN_RETRIES;
  const options: FluxNodeResolvedOptions = {
    retries: Math.max(FLUXNODE_MIN_RETRIES, rawRetries),
    judge: (resolved["judge"]?.value as FluxNodeJudgeMode | undefined) ?? "auto",
    budgetUsd: typeof resolved["budgetUsd"]?.value === "number" ? resolved["budgetUsd"].value : FLUXNODE_DEFAULT_BUDGET_USD,
    mode: (resolved["mode"]?.value as FluxNodeRunMode | undefined) ?? "auto",
    recordings: resolved["recordings"]?.value !== false,
    offlineEngine: resolved["offlineEngine"]?.value !== false,
    prediction: (resolved["prediction"]?.value as FluxNodePredictionMode | undefined) ?? "off"
  };
  if (typeof resolved["model"]?.value === "string") options.model = resolved["model"].value;
  if (typeof resolved["timeoutMs"]?.value === "number") options.timeoutMs = resolved["timeoutMs"].value;
  // `startingHumanness` travels as the request's starting value and must not override a Flow or task level.
  if (typeof resolved["humanness"]?.value === "number" && resolved["humanness"]?.via !== "startingHumanness") {
    options.humanness = resolved["humanness"].value;
  }

  const nonDefault = (key: string) => resolved[key] !== undefined && resolved[key]!.setBy !== "default" && resolved[key]!.value !== undefined;
  const str = (key: string) => (nonDefault(key) && typeof resolved[key]!.value === "string" ? (resolved[key]!.value as string) : undefined);
  const num = (key: string) => (nonDefault(key) && typeof resolved[key]!.value === "number" ? (resolved[key]!.value as number) : undefined);
  const bool = (key: string) => (nonDefault(key) && typeof resolved[key]!.value === "boolean" ? (resolved[key]!.value as boolean) : undefined);

  const models: FluxNodeResolvedOverrides["models"] = {};
  if (str("models.explore") !== undefined) models.explore = str("models.explore");
  if (str("models.judge") !== undefined) models.judge = str("models.judge");
  if (str("models.repair") !== undefined) models.repair = str("models.repair");

  const deadlines: FluxNodeResolvedOverrides["deadlines"] = {};
  if (num("deadlines.llmCallMs") !== undefined) deadlines.llmCallMs = num("deadlines.llmCallMs");
  if (num("deadlines.actionTimeoutMs") !== undefined) deadlines.actionTimeoutMs = num("deadlines.actionTimeoutMs");
  if (num("deadlines.judgeMs") !== undefined) deadlines.judgeMs = num("deadlines.judgeMs");
  if (num("deadlines.personWaitMs") !== undefined) deadlines.personWaitMs = num("deadlines.personWaitMs");
  const silenceBase = num("deadlines.modelSilence.baseMs");
  const silenceCap = num("deadlines.modelSilence.capMs");
  if (silenceBase !== undefined || silenceCap !== undefined) {
    deadlines.modelSilence = { ...(silenceBase === undefined ? {} : { baseMs: silenceBase }), ...(silenceCap === undefined ? {} : { capMs: silenceCap }) };
  }

  const retryWaits: FluxNodeResolvedOverrides["retryWaits"] = {};
  if (nonDefault("retryWaits.backoffMs") && Array.isArray(resolved["retryWaits.backoffMs"]!.value)) {
    retryWaits.backoffMs = [...(resolved["retryWaits.backoffMs"]!.value as number[])];
  }
  if (num("retryWaits.perNodeMs") !== undefined) retryWaits.perNodeMs = num("retryWaits.perNodeMs");
  if (num("retryWaits.perRunMs") !== undefined) retryWaits.perRunMs = num("retryWaits.perRunMs");

  const pace: FluxNodeResolvedOverrides["pace"] = {};
  if (num("pace.minStepGapMs") !== undefined) pace.minStepGapMs = num("pace.minStepGapMs");

  const predictionPolicy: FluxNodeResolvedOverrides["predictionPolicy"] = {};
  if (num("predictionPolicy.minConfidence") !== undefined) predictionPolicy.minConfidence = num("predictionPolicy.minConfidence");
  if (num("predictionPolicy.minObservations") !== undefined) predictionPolicy.minObservations = num("predictionPolicy.minObservations");
  if (num("predictionPolicy.ewmaAlpha") !== undefined) predictionPolicy.ewmaAlpha = num("predictionPolicy.ewmaAlpha");
  if (num("predictionPolicy.decayOnMiss") !== undefined) predictionPolicy.decayOnMiss = num("predictionPolicy.decayOnMiss");
  if (num("predictionPolicy.prepMinConfidence") !== undefined) predictionPolicy.prepMinConfidence = num("predictionPolicy.prepMinConfidence");
  if (num("predictionPolicy.maxEntries") !== undefined) predictionPolicy.maxEntries = num("predictionPolicy.maxEntries");
  if (num("predictionPolicy.ttlMs") !== undefined) predictionPolicy.ttlMs = num("predictionPolicy.ttlMs");
  if (bool("predictionPolicy.allowInExplore") !== undefined) predictionPolicy.allowInExplore = bool("predictionPolicy.allowInExplore");

  const repeatPolicy: FluxNodeResolvedOverrides["repeatPolicy"] = {};
  if (str("repeatPolicy.mode") !== undefined) repeatPolicy.mode = str("repeatPolicy.mode") as NonNullable<FluxNodeResolvedOverrides["repeatPolicy"]["mode"]>;
  if (num("repeatPolicy.exactRepeatLimit") !== undefined) repeatPolicy.exactRepeatLimit = num("repeatPolicy.exactRepeatLimit");
  if (num("repeatPolicy.nearRepeatAt") !== undefined) repeatPolicy.nearRepeatAt = num("repeatPolicy.nearRepeatAt");
  if (num("repeatPolicy.sameSuccessAt") !== undefined) repeatPolicy.sameSuccessAt = num("repeatPolicy.sameSuccessAt");
  if (num("repeatPolicy.sameActAt") !== undefined) repeatPolicy.sameActAt = num("repeatPolicy.sameActAt");
  if (num("repeatPolicy.singleCycleAt") !== undefined) repeatPolicy.singleCycleAt = num("repeatPolicy.singleCycleAt");
  if (num("repeatPolicy.noProgressWindow") !== undefined) repeatPolicy.noProgressWindow = num("repeatPolicy.noProgressWindow");
  if (num("repeatPolicy.refusalsBeforeChange") !== undefined) repeatPolicy.refusalsBeforeChange = num("repeatPolicy.refusalsBeforeChange");
  if (bool("repeatPolicy.allowSameViewActionRepeat") !== undefined) repeatPolicy.allowSameViewActionRepeat = bool("repeatPolicy.allowSameViewActionRepeat");

  const overrides: FluxNodeResolvedOverrides = {
    prompts: nonDefault("prompts") ? structuredClone(resolved["prompts"]!.value as FluxNodeResolvedOverrides["prompts"]) : {},
    judgeCriteria: nonDefault("judgeCriteria") && Array.isArray(resolved["judgeCriteria"]!.value) ? [...(resolved["judgeCriteria"]!.value as string[])] : [],
    tools: nonDefault("tools") ? structuredClone(resolved["tools"]!.value as FluxNodeResolvedOverrides["tools"]) : {},
    models,
    deadlines,
    retryWaits,
    pace,
    predictionPolicy,
    repeatPolicy
  };
  const hasOverrides = rawInputs?.specOverrides !== undefined || rawInputs?.runOverrides !== undefined || OVERRIDE_KEYS.some((key) => resolved[key]?.setBy !== "default");
  return { options, rawRetries, overrides, hasOverrides };
}

/** Provenance record of resolved settings, keeping prompt, tool and criteria text out as digests. */
export function fluxNodeRunSettingsProvenance(
  resolved: ResolvedSettings,
  applied: Readonly<Record<string, { value?: JsonValue | undefined; why: string }>> = {}
): FluxNodeRunSettings {
  const out: FluxNodeRunSettings = {};
  for (const [key, entry] of Object.entries(resolved)) {
    const value = recordedSettingValue(key, entry.value);
    const rule = applied[key];
    const record: FluxNodeRunSetting = {
      ...(value === undefined ? {} : { value }),
      setBy: entry.setBy,
      ...(entry.from === undefined ? {} : { from: entry.from }),
      ...(entry.via === undefined ? {} : { via: entry.via }),
      ...(entry.entries === undefined ? {} : { entries: structuredClone(entry.entries) }),
      ...(rule === undefined ? {} : { applied: { ...(rule.value === undefined ? {} : { value: rule.value }), why: rule.why } })
    };
    out[key] = record;
  }
  return out;
}

function recordedSettingValue(key: string, value: unknown): JsonValue | undefined {
  if (value === undefined) return undefined;
  if ((key === "prompts" || key === "tools") && typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries: Record<string, JsonValue> = {};
    for (const [id, entry] of Object.entries(value as Record<string, { mode?: unknown; text?: unknown }>)) {
      if (typeof entry !== "object" || entry === null || typeof entry.mode !== "string") continue;
      entries[id] = { mode: entry.mode, ...(typeof entry.text === "string" ? { digest: sha256(entry.text) } : {}) };
    }
    return entries;
  }
  if (key === "judgeCriteria" && Array.isArray(value)) {
    const criteria = value.filter((item): item is string => typeof item === "string");
    return criteria.length === 0 ? [] : { count: criteria.length, digest: sha256(canonicalJson(criteria)) };
  }
  return structuredClone(value) as JsonValue;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
