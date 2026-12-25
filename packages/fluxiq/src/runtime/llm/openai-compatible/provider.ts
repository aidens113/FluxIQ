// Generic OpenAI-compatible `AutomationStudioLlmProvider` adapter supporting all non-native catalog providers and custom endpoints.

import type { ModelProviderId } from "@fluxiq/contracts/platform";
import { findSuggestedModel, getProviderCatalogEntry } from "../../models/catalog/index.ts";
import { executeOpenAiCompatibleCompletion, type OpenAiCompatibleMessage } from "../../models/providers/index.ts";
import { classifyProviderError } from "../../models/router/index.ts";
import type {
  AutomationStudioLlmProvider,
  AutomationStudioLlmStructuredResponse,
  AutomationStudioLlmTaskRequest
} from "../harness/index.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS, AutomationStudioLlmProviderError, type AutomationStudioLlmOpaqueSecretResolver } from "../provider-contract.ts";
import { automationStudioLlmTaskMessages } from "../provider-task/index.ts";
import type { AutomationStudioLlmSecretReference } from "../deepseek/index.ts";

export type AutomationStudioOpenAiCompatibleProviderOptions = {
  provider: ModelProviderId;
  model: string;
  secretReference: AutomationStudioLlmSecretReference;
  resolveSecret: AutomationStudioLlmOpaqueSecretResolver;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  customHeaders?: Readonly<Record<string, string>> | undefined;
  fetchImpl?: typeof fetch | undefined;
  maxResponseBytes?: number | undefined;
};

function unwrapJsonFence(trimmed: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

export function createAutomationStudioOpenAiCompatibleProvider(
  options: AutomationStudioOpenAiCompatibleProviderOptions
): AutomationStudioLlmProvider {
  const entry = getProviderCatalogEntry(options.provider);
  const reference = options.secretReference?.id?.trim();
  if (options.secretReference?.kind !== "secret_reference" || !/^secret:[a-z0-9_.:-]{1,180}$/iu.test(reference ?? "")) {
    throw new AutomationStudioLlmProviderError("llm.provider_secret_reference_invalid", "A valid opaque secret reference is required.");
  }
  const suggested = findSuggestedModel(options.provider, options.model);
  const inRate = suggested?.freeTier ? 0 : suggested?.inputUsdPerMillion ?? 0;
  const outRate = suggested?.freeTier ? 0 : suggested?.outputUsdPerMillion ?? 0;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    metadata: { provider: options.provider, model: options.model },
    estimateCostUsd: ({ inputTokens, outputTokens }) =>
      (Math.max(0, inputTokens) * inRate + Math.max(0, outputTokens) * outRate) / 1_000_000,
    runTask: async (request: AutomationStudioLlmTaskRequest, execution) => {
      const timeoutMs = Math.min(Math.max(1, request.timeoutMs), AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS);
      const taskMessages = automationStudioLlmTaskMessages(request);
      const messages: OpenAiCompatibleMessage[] = taskMessages.map((msg) => ({
        role: msg.role,
        content: msg.content
      }));
      const previewBody = JSON.stringify({ model: options.model, messages });
      let secret = "";
      if (entry.keyPolicy !== "none") {
        try {
          secret = await options.resolveSecret({
            provider: options.provider,
            secretReference: reference,
            projectId: request.context.projectId,
            flowId: request.context.flowId,
            requestId: request.requestId,
            purpose: "llm_provider_request",
            outboundBody: previewBody,
            signal: execution?.signal ?? AbortSignal.timeout(timeoutMs)
          });
        } catch (err) {
          if (entry.keyPolicy === "required") {
            throw new AutomationStudioLlmProviderError(
              "llm.provider_secret_unavailable",
              err instanceof Error && err.message ? err.message : `The configured ${entry.displayName} key could not be released.`
            );
          }
        }
        if (entry.keyPolicy === "required" && !secret.trim()) {
          throw new AutomationStudioLlmProviderError(
            "llm.provider_secret_unavailable",
            `The configured ${entry.displayName} key could not be released.`
          );
        }
      }

      const result = await executeOpenAiCompatibleCompletion({
        provider: entry,
        apiKey: secret || null,
        baseUrl: options.baseUrl,
        accountId: options.accountId,
        customHeaders: options.customHeaders,
        model: options.model,
        messages,
        maxTokens: request.tokenLimits.maxOutputTokens,
        responseFormat: { type: "json_object" },
        stream: false,
        timeoutMs,
        ...(options.maxResponseBytes ? { maxResponseBytes: options.maxResponseBytes } : {}),
        requestId: request.requestId,
        fetchImpl,
        signal: execution?.signal,
        onProgress: execution?.progress
      });

      if (!result.ok) {
        const classified = classifyProviderError(options.provider, result.status, result.bodyText, result.headers);
        if (classified.kind === "out_of_credits") {
          throw new AutomationStudioLlmProviderError("llm.provider_balance_exhausted", `${entry.displayName} reports no credit left.`, false, result.status);
        }
        if (classified.kind === "auth_invalid") {
          throw new AutomationStudioLlmProviderError("llm.provider_auth_failed", `${entry.displayName} rejected the configured credential.`, false, result.status);
        }
        if (classified.kind === "rate_limited") {
          throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", `${entry.displayName} rate limited the request.`, true, result.status, undefined, undefined, undefined, undefined, undefined, undefined, classified.retryAfterMs);
        }
        if (classified.kind === "payload_too_large") {
          throw new AutomationStudioLlmProviderError("llm.provider_input_budget_exceeded", classified.message, false, result.status);
        }
        throw new AutomationStudioLlmProviderError("llm.provider_http_error", classified.message, classified.retryable, result.status);
      }

      const trimmed = unwrapJsonFence(result.response.text.trim());
      if (!trimmed) {
        throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", `${entry.displayName} returned an empty response.`, true);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", `${entry.displayName} returned non-JSON structured output.`, true);
      }
      const usage = result.response.usage;
      const estimatedCostUsd = usage.reportedCostUsd ?? (usage.inputTokens * inRate + usage.outputTokens * outRate) / 1_000_000;
      const summary = {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        cacheHitInputTokens: usage.cachedInputTokens,
        cacheMissInputTokens: Math.max(0, usage.inputTokens - usage.cachedInputTokens),
        estimatedCostUsd
      };
      return {
        response: parsed as AutomationStudioLlmStructuredResponse,
        usage: summary
      };
    }
  };
}
