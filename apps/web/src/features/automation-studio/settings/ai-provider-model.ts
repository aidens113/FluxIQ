import { AUTOMATION_STUDIO_DEEPSEEK_DEFAULT_MODEL } from "fluxiq/automation/llm-models";
import type { SecretKeySummary } from "fluxiq/secret-keys";
import {
  FLOW_LLM_PROVIDERS,
  applyFlowAdaptationMode,
  flowLlmProvider,
  normalizedProviderLabel,
  type FlowSettingsDraft
} from "./flow-settings-model";

/** Default router-managed option: Core's MeritRouter selects the best healthy endpoint and key dynamically. */
export const FLOW_AUTO_LLM_PROVIDER = {
  id: "auto",
  label: "Auto (router)",
  models: [AUTOMATION_STUDIO_DEEPSEEK_DEFAULT_MODEL]
} as const;

/** Full provider selector list including the `"auto"` router-managed option first. */
export const FLOW_LLM_PROVIDER_OPTIONS = [FLOW_AUTO_LLM_PROVIDER, ...FLOW_LLM_PROVIDERS] as const;

/**
 * The AI provider controls: whether a usable bring-your-own model key
 * exists, and the plain on/off adaptation switch.
 *
 * Readiness follows the selected provider (or any usable LLM key when `"auto"`).
 * The switch is a view over the existing adaptation mode rather than a second
 * setting: on is `fully_adaptive`, off is `no_llm_intervention`, and both go
 * through `applyFlowAdaptationMode` so every permission it sets moves with it.
 */

/** Only what the section reads from a key. Values are never part of it. */
export type AiProviderKeySummary = Pick<SecretKeySummary, "id" | "name" | "kind" | "provider" | "scope" | "scopeRef" | "enabled">;

export type AiProviderKeyAvailability = {
  /**
   * `ready`: at least one key can be used. `missing`: no key for this provider exists.
   * `unusable`: matching keys exist but are disabled or scoped elsewhere.
   * `loading`: the key list is being read. `unknown`: it could not be read, or
   * was never requested -- which is not the same as having no key.
   */
  status: "ready" | "missing" | "unusable" | "loading" | "unknown";
  usableKeys: AiProviderKeySummary[];
  summary: string;
};

/** Compatibility type for existing DeepSeek callers. */
export type DeepSeekKeyAvailability = AiProviderKeyAvailability;

/** Where AI keys are added and managed: AI keys in Settings. */
export const AI_PROVIDER_SECRET_KEYS_HREF = "/settings#ai-keys";
export const AI_PROVIDER_ADAPTATION_OFF_EXPLANATION = "Off: runs use only the steps FluxIQ has already learned and never call the model; if a page has changed, the run stops instead of adapting.";
export const AI_PROVIDER_ADAPTATION_ON_EXPLANATION = "On: when a page changes, FluxIQ asks the selected model to repair the step, then reuses the fix so later runs do not need AI.";

export function aiProviderKeyAvailability(input: {
  provider?: string;
  keys: readonly AiProviderKeySummary[] | null;
  loading: boolean;
  error: string;
  /** A Flow-scoped key counts only for this Flow; without one, only global keys count. */
  flowId?: string | null;
}): AiProviderKeyAvailability {
  const isAuto = input.provider === FLOW_AUTO_LLM_PROVIDER.id;
  const label = isAuto ? FLOW_AUTO_LLM_PROVIDER.label : flowLlmProvider(input.provider ?? "deepseek").label;
  if (input.loading) return { status: "loading", usableKeys: [], summary: isAuto ? "Checking for an AI key..." : `Checking for a ${label} API key...` };
  if (input.error) return { status: "unknown", usableKeys: [], summary: `Your API keys could not be read: ${input.error}` };
  if (!input.keys) return { status: "unknown", usableKeys: [], summary: "Your API keys have not been checked yet." };
  const targetId = isAuto ? null : flowLlmProvider(input.provider ?? "deepseek").id;
  const providerKeys = input.keys.filter((key) =>
    key.kind === "llm" && (targetId === null || normalizedProviderLabel(key.provider) === targetId)
  );
  const usableKeys = providerKeys.filter((key) =>
    key.enabled === true && (key.scope === "global" || (Boolean(input.flowId) && key.scope === "flow" && key.scopeRef === input.flowId))
  );
  if (usableKeys.length) {
    return {
      status: "ready",
      usableKeys,
      summary: usableKeys.length === 1
        ? `${label} key "${usableKeys[0]!.name}" is ready.`
        : `${usableKeys.length} ${label} keys are ready.`
    };
  }
  if (providerKeys.length) {
    const disabled = providerKeys.every((key) => key.enabled !== true);
    return {
      status: "unusable",
      usableKeys: [],
      summary: disabled
        ? `Your ${label} key is disabled. Enable it or add a new one.`
        : `Your ${label} key is limited to another scope. Add a global ${label} key so every automation can use it.`
    };
  }
  return { status: "missing", usableKeys: [], summary: isAuto ? "No AI key has been added yet." : `No ${label} API key has been added yet.` };
}

export function aiProviderAdaptationIsOn(draft: Pick<FlowSettingsDraft, "adaptationMode">): boolean {
  return draft.adaptationMode !== "no_llm_intervention";
}

export function applyAiProviderAdaptationSwitch(draft: FlowSettingsDraft, on: boolean): FlowSettingsDraft {
  return applyFlowAdaptationMode(draft, on ? "fully_adaptive" : "no_llm_intervention");
}

/** Compatibility name for callers that explicitly use DeepSeek. */
export const deepSeekKeyAvailability = aiProviderKeyAvailability;
