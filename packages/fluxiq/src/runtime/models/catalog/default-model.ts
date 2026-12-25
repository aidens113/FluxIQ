import { isModelProviderId, type ModelProviderId } from "@fluxiq/contracts/platform";
import { automationStudioSetting } from "../../run-settings/read-only/index.ts";
import { AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL, isAutomationStudioAnthropicModel, type AutomationStudioAnthropicModel } from "./anthropic.ts";
import { PROVIDER_CATALOG, inferProviderFromModelId } from "./provider-catalog.ts";

export type AutomationStudioLlmModel = string;
export type AutomationStudioLlmProviderId = ModelProviderId;

export function automationStudioLlmModelProvider(value: unknown): AutomationStudioLlmProviderId | undefined {
  if (isAutomationStudioAnthropicModel(value)) return "anthropic";
  if (value === "deepseek-flash" || value === "deepseek-v4-pro") return "deepseek";
  return inferProviderFromModelId(value);
}

export function isAutomationStudioLlmProviderId(value: unknown): value is AutomationStudioLlmProviderId {
  return isModelProviderId(value);
}

export function automationStudioLlmProviderLabel(value: AutomationStudioLlmProviderId): string {
  return PROVIDER_CATALOG[value]?.displayName ?? value;
}

/**
 * The explicitly configured `model` setting from the current run's settings frame or the bound
 * server layer outside a run, read at call time; `undefined` when unset. Refuses an unknown id.
 */
export function automationStudioLlmNamedDefaultModel(configured?: string): AutomationStudioLlmModel | undefined {
  const raw = (configured ?? automationStudioSetting<string>("model"))?.trim();
  if (!raw) return undefined;
  if (automationStudioLlmModelProvider(raw)) return raw;
  throw new Error(`Setting "model" must name a configured provider model; received ${JSON.stringify(raw)}. Unset it to use the default, deepseek-flash.`);
}

/**
 * The effective default model at call time: the configured `model` setting when set, else Core's
 * built-in default `deepseek-flash`. A bad configured model id throws rather than silently falling
 * back.
 */
export function resolveAutomationStudioLlmDefaultModel(configured?: string): AutomationStudioLlmModel {
  return automationStudioLlmNamedDefaultModel(configured) ?? "deepseek-flash";
}

/** Built-in default model constant (for static defaults and fixtures; runtime callers read `resolveAutomationStudioLlmDefaultModel()`). */
export const AUTOMATION_STUDIO_LLM_DEFAULT_MODEL: AutomationStudioLlmModel = "deepseek-flash";

/** Built-in Anthropic default model constant (for static defaults and fixtures; runtime callers read `automationStudioLlmProviderDefaultModel("anthropic")`). */
export const AUTOMATION_STUDIO_ANTHROPIC_DEFAULT_MODEL: AutomationStudioAnthropicModel = AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL;

/**
 * The default model for `provider`, read at call time from the current run or server settings: when
 * the configured `model` belongs to `provider`, returns it; otherwise returns `provider`'s built-in
 * default (or first suggested model).
 */
export function automationStudioLlmProviderDefaultModel(provider: AutomationStudioLlmProviderId): AutomationStudioLlmModel {
  const configured = resolveAutomationStudioLlmDefaultModel();
  if (automationStudioLlmModelProvider(configured) === provider) return configured;
  if (provider === "anthropic") return AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL;
  if (provider === "deepseek") return "deepseek-flash";
  return PROVIDER_CATALOG[provider]?.suggestedModels[0]?.model ?? "default";
}

/** The boundary every settings surface and resolver uses: no provider/model mismatch is inferred away. */
export function assertAutomationStudioLlmModelBinding(provider: unknown, model: unknown): void {
  if (provider !== undefined && !isAutomationStudioLlmProviderId(provider)) {
    throw new Error(`Unsupported LLM provider ${JSON.stringify(provider)}.`);
  }
  if (model !== undefined && (typeof model !== "string" || !model.trim())) {
    throw new Error(`Unsupported model ${JSON.stringify(model)}.`);
  }
  const owner = model === undefined ? undefined : automationStudioLlmModelProvider(model);
  if (provider === undefined || provider === "anthropic" || provider === "deepseek") {
    if (model !== undefined && !owner) {
      throw new Error(`Unsupported model ${JSON.stringify(model)}.`);
    }
    if (provider !== undefined && owner !== undefined && owner !== provider) {
      throw new Error("The selected model does not belong to the selected provider.");
    }
    return;
  }
  // OpenAI-compatible hosts (e.g. OpenRouter, DeepInfra, custom gateways) serve vendor-prefixed ids like `anthropic/...` or `openai/...`.
  const slashPrefixed = typeof model === "string" && model.includes("/");
  if (!slashPrefixed && owner !== undefined && owner !== provider) {
    throw new Error("The selected model does not belong to the selected provider.");
  }
}
