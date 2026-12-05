// Core's own model setup for one model on one key: what every host gets.
//
// The session-key resolver (`./session-key-provider.ts`) answers a person's call with it, on the key Secret Keys
// releases for that person; a host that holds a key itself (a harness reading it from its environment, say) answers
// with the same thing and says only which model and how to get the key. So the provider, its model's window, the
// reply reserve and the silence timeout are Core's in both, and neither names any money: a run's purse is the run's
// own (`../answer-first/attempt-purse/budget-usd.ts`), and its count of decisions prices caching from what each call
// reports (`./loop-budget.ts`). Nothing about cost or caching is the host's to set (user, 2026-12-04: "caching and all
// this other stuff needs to work as part of fluxiq CORE. The user shouldnt have to worry about any of this.").

import { AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS } from "../models/limits/index.ts";
import { AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS, automationStudioLlmModelProvider, isAutomationStudioAnthropicModel } from "./models/index.ts";
import { AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS } from "./harness/index.ts";
import { createAutomationStudioAnthropicProvider, createAutomationStudioDeepSeekProvider } from "./provider-factories.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS, type AutomationStudioLlmOpaqueSecretResolver } from "./provider-contract.ts";
import type { AutomationStudioLlmProviderResolution } from "./resolver-contract.ts";

/**
 * Core's model setup for `model` (one of Core's catalog models; its provider is the catalog's), its key answered per
 * call by `resolveSecret`: the provider, one call's token limits in that model's window with the harness's reply
 * reserve kept out of it, and the longest silence a call may keep. A model outside the catalog is refused by name.
 */
export function automationStudioKeyedProviderResolution(options: {
  model: string;
  resolveSecret: AutomationStudioLlmOpaqueSecretResolver;
  /** The opaque name the key goes by in the provider's own checks; never the key. */
  secretReferenceId?: string;
  fetchImpl?: typeof fetch;
  /** `false` keeps an evidence decision on its JSON-text transport instead of one native tool call (D12, t1038). */
  decisionTools?: boolean;
}): AutomationStudioLlmProviderResolution {
  const providerId = automationStudioLlmModelProvider(options.model);
  if (providerId !== "anthropic" && providerId !== "deepseek") throw new Error(`"${options.model}" is not one of Core's models.`);
  const factory = providerId === "anthropic" ? createAutomationStudioAnthropicProvider : createAutomationStudioDeepSeekProvider;
  const provider = factory({
    secretReference: { kind: "secret_reference", id: options.secretReferenceId ?? `secret:session-${providerId}-key` },
    model: options.model,
    resolveSecret: options.resolveSecret,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.decisionTools === undefined ? {} : { decisionTools: options.decisionTools })
  });
  const window = (isAutomationStudioAnthropicModel(options.model)
    ? AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS[options.model]
    : AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS[options.model as keyof typeof AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS]).contextTokens;
  return {
    provider,
    tokenLimits: { maxInputTokens: window - AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxOutputTokens: AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxTotalTokens: window },
    timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
  };
}
