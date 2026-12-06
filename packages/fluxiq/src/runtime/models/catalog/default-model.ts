import { automationStudioSetting } from "../../run-settings/read-only/index.ts";
import { AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL, isAutomationStudioAnthropicModel, type AutomationStudioAnthropicModel } from "./anthropic.ts";

export type AutomationStudioLlmModel = AutomationStudioAnthropicModel | "deepseek-flash" | "deepseek-v4-pro";
export type AutomationStudioLlmProviderId = "deepseek" | "anthropic";

export function automationStudioLlmModelProvider(value: unknown): AutomationStudioLlmProviderId | undefined {
  if (isAutomationStudioAnthropicModel(value)) return "anthropic";
  return value === "deepseek-flash" || value === "deepseek-v4-pro" ? "deepseek" : undefined;
}

export function isAutomationStudioLlmProviderId(value: unknown): value is AutomationStudioLlmProviderId {
  return value === "anthropic" || value === "deepseek";
}

export function automationStudioLlmProviderLabel(value: AutomationStudioLlmProviderId): string {
  return value === "anthropic" ? "Anthropic (Claude)" : "DeepSeek";
}

/**
 * The explicitly configured `model` setting from the current run's settings frame or the bound
 * server layer outside a run, read at call time; `undefined` when unset. Refuses an unknown id.
 */
export function automationStudioLlmNamedDefaultModel(configured?: string): AutomationStudioLlmModel | undefined {
  const raw = (configured ?? automationStudioSetting<string>("model"))?.trim();
  if (!raw) return undefined;
  if (automationStudioLlmModelProvider(raw)) return raw as AutomationStudioLlmModel;
  throw new Error(`Setting "model" must name a configured DeepSeek or Anthropic (Claude) model; received ${JSON.stringify(raw)}. Unset it to use the default, deepseek-flash.`);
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
 * default.
 */
export function automationStudioLlmProviderDefaultModel(provider: AutomationStudioLlmProviderId): AutomationStudioLlmModel {
  const configured = resolveAutomationStudioLlmDefaultModel();
  if (automationStudioLlmModelProvider(configured) === provider) return configured;
  return provider === "anthropic" ? AUTOMATION_STUDIO_ANTHROPIC_BUILT_IN_DEFAULT_MODEL : "deepseek-flash";
}

/** The boundary every settings surface and resolver uses: no provider/model mismatch is inferred away. */
export function assertAutomationStudioLlmModelBinding(provider: unknown, model: unknown): void {
  if (provider !== undefined && !isAutomationStudioLlmProviderId(provider)) throw new Error("Live LLM execution supports DeepSeek and Anthropic (Claude).");
  const owner = automationStudioLlmModelProvider(model);
  if (model !== undefined && !owner) throw new Error(`Unsupported DeepSeek or Anthropic (Claude) model ${JSON.stringify(model)}.`);
  if (provider !== undefined && owner !== undefined && owner !== provider) throw new Error("The selected model does not belong to the selected provider.");
}
