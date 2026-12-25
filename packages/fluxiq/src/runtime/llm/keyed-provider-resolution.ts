// Core's own model setup for one model on one key: what every host gets.
//
// The session-key resolver (`./session-key-provider.ts`) answers a person's call with it, on the key Secret Keys
// releases for that person; a host that holds a key itself (a harness reading it from its environment, say) answers
// with the same thing and says only which model and how to get the key. So the provider, its model's window, the
// reply reserve and the silence timeout are Core's in both, and neither names any money: a run's purse is the run's
// own (`../answer-first/attempt-purse/budget-usd.ts`), and its count of decisions prices caching from what each call
// reports (`./loop-budget.ts`). Nothing about cost or caching is the host's to set (user, 2026-12-04: "caching and all
// this other stuff needs to work as part of fluxiq CORE. The user shouldnt have to worry about any of this.").

import type { ModelApiKind, ModelProviderId } from "@fluxiq/contracts/platform";
import { AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS } from "../models/limits/index.ts";
import {
  AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS,
  automationStudioLlmModelProvider,
  findSuggestedModel,
  getProviderCatalogEntry,
  isAutomationStudioAnthropicModel
} from "./models/index.ts";
import { AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS } from "./harness/index.ts";
import {
  createAutomationStudioAnthropicProvider,
  createAutomationStudioDeepSeekProvider,
  createAutomationStudioOpenAiCompatibleProvider
} from "./provider-factories.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS, type AutomationStudioLlmOpaqueSecretResolver } from "./provider-contract.ts";
import type { AutomationStudioLlmProviderResolution } from "./resolver-contract.ts";

const DEFAULT_COMPAT_CONTEXT_TOKENS = 128_000;

/**
 * Core's model setup for `model` on any of the 27 catalog providers (native Anthropic/DeepSeek adapters
 * when matching catalog models, or the generic OpenAI-compatible adapter for all other providers and custom endpoints).
 */
export function automationStudioKeyedProviderResolution(options: {
  model: string;
  provider?: ModelProviderId | undefined;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  apiKind?: ModelApiKind | null | undefined;
  customHeaders?: Readonly<Record<string, string>> | undefined;
  resolveSecret: AutomationStudioLlmOpaqueSecretResolver;
  /** The opaque name the key goes by in the provider's own checks; never the key. */
  secretReferenceId?: string;
  fetchImpl?: typeof fetch;
  /** `false` keeps an evidence decision on its JSON-text transport instead of one native tool call (D12, t1038). */
  decisionTools?: boolean;
}): AutomationStudioLlmProviderResolution {
  const providerId = options.provider ?? automationStudioLlmModelProvider(options.model);
  if (!providerId) throw new Error(`"${options.model}" is not one of Core's models.`);
  const secretReference = { kind: "secret_reference" as const, id: options.secretReferenceId ?? `secret:session-${providerId}-key` };
  const entry = getProviderCatalogEntry(providerId);

  if (providerId === "anthropic" && isAutomationStudioAnthropicModel(options.model) && !options.baseUrl && (options.apiKind ?? entry.apiKind) === "anthropic") {
    const provider = createAutomationStudioAnthropicProvider({
      secretReference,
      model: options.model,
      resolveSecret: options.resolveSecret,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.decisionTools === undefined ? {} : { decisionTools: options.decisionTools })
    });
    const window = AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS[options.model].contextTokens;
    return {
      provider,
      tokenLimits: { maxInputTokens: window - AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxOutputTokens: AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxTotalTokens: window },
      timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
    };
  }

  if (providerId === "deepseek" && (options.model === "deepseek-flash" || options.model === "deepseek-v4-pro") && !options.baseUrl) {
    const provider = createAutomationStudioDeepSeekProvider({
      secretReference,
      model: options.model,
      resolveSecret: options.resolveSecret,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.decisionTools === undefined ? {} : { decisionTools: options.decisionTools })
    });
    const window = AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS[options.model].contextTokens;
    return {
      provider,
      tokenLimits: { maxInputTokens: window - AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxOutputTokens: AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, maxTotalTokens: window },
      timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
    };
  }

  const provider = createAutomationStudioOpenAiCompatibleProvider({
    provider: providerId,
    model: options.model,
    secretReference,
    resolveSecret: options.resolveSecret,
    baseUrl: options.baseUrl,
    accountId: options.accountId,
    customHeaders: options.customHeaders,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
  });
  const suggested = findSuggestedModel(providerId, options.model);
  const window = suggested?.contextWindow ?? DEFAULT_COMPAT_CONTEXT_TOKENS;
  const replyTokens = Math.min(AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, Math.max(1_024, Math.floor(window / 4)));
  return {
    provider,
    tokenLimits: { maxInputTokens: Math.max(1_024, window - replyTokens), maxOutputTokens: replyTokens, maxTotalTokens: window },
    timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
  };
}
