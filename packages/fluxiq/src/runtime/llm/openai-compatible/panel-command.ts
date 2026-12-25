// Panel chat command model adapter backed by any OpenAI-compatible provider (or custom endpoint).

import type { ModelApiKind, ModelProviderId } from "@fluxiq/contracts/platform";
import type {
  AutomationStudioConversationCaller,
  AutomationStudioConversationModel,
  AutomationStudioConversationModelTurn
} from "../../conversations/index.ts";
import { getProviderCatalogEntry } from "../../models/catalog/index.ts";
import { executeOpenAiCompatibleCompletion, type OpenAiCompatibleMessage } from "../../models/providers/index.ts";
import { classifyProviderError } from "../../models/router/index.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS, AutomationStudioLlmProviderError } from "../provider-contract.ts";

export type AutomationStudioOpenAiCompatiblePanelCommandOptions = {
  provider: ModelProviderId;
  model: string;
  resolveKey(caller: AutomationStudioConversationCaller | null): Promise<string>;
  baseUrl?: string | null | undefined;
  accountId?: string | null | undefined;
  apiKind?: ModelApiKind | null | undefined;
  customHeaders?: Readonly<Record<string, string>> | undefined;
  fetchImpl?: typeof fetch | undefined;
  maxResponseBytes?: number | undefined;
};

function mapTurn(turn: AutomationStudioConversationModelTurn): OpenAiCompatibleMessage {
  if (turn.author === "person") return { role: "user", content: turn.text };
  return { role: "assistant", content: turn.author === "panel" ? `[The panel reported] ${turn.text}` : turn.text };
}

export function createAutomationStudioOpenAiCompatiblePanelCommandModel(
  options: AutomationStudioOpenAiCompatiblePanelCommandOptions
): AutomationStudioConversationModel {
  const entry = getProviderCatalogEntry(options.provider);
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    name: `${options.provider}:${options.model}`,
    decide: async (request, execution) => {
      let key = "";
      if (entry.keyPolicy !== "none") {
        try {
          key = await options.resolveKey(execution.caller);
        } catch (error) {
          if (entry.keyPolicy === "required") {
            throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", error instanceof Error ? error.message : "No model key could be released.", false);
          }
        }
        if (entry.keyPolicy === "required" && !key) {
          throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", "No model key could be released.", false);
        }
      }
      const messages: OpenAiCompatibleMessage[] = [
        ...request.transcript.map(mapTurn),
        { role: "user", content: request.message },
        ...(request.correction ? [{ role: "user" as const, content: request.correction }] : [])
      ];
      const result = await executeOpenAiCompatibleCompletion({
        provider: entry,
        apiKey: key || null,
        baseUrl: options.baseUrl,
        accountId: options.accountId,
        customHeaders: options.customHeaders,
        model: options.model,
        system: request.instructions,
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        stream: false,
        timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS,
        ...(options.maxResponseBytes ? { maxResponseBytes: options.maxResponseBytes } : {}),
        fetchImpl,
        signal: execution.signal
      });
      if (!result.ok) {
        const classified = classifyProviderError(options.provider, result.status, result.bodyText, result.headers);
        if (classified.kind === "out_of_credits") {
          throw new AutomationStudioLlmProviderError("llm.provider_balance_exhausted", `${entry.displayName} says the account has no credit left.`, false, result.status);
        }
        if (classified.kind === "auth_invalid") {
          throw new AutomationStudioLlmProviderError("llm.provider_auth_failed", `${entry.displayName} rejected the configured credential.`, false, result.status);
        }
        if (classified.kind === "rate_limited") {
          throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", `${entry.displayName} rate limited the request.`, true, result.status, undefined, undefined, undefined, undefined, undefined, undefined, classified.retryAfterMs);
        }
        throw new AutomationStudioLlmProviderError("llm.provider_http_error", classified.message, classified.retryable, result.status);
      }
      if (result.response.usage.reportedCostUsd !== null) {
        execution.paid?.(result.response.usage.reportedCostUsd);
      }
      if (!result.response.text.trim()) {
        throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", `${entry.displayName} returned an empty reply.`, true);
      }
      return result.response.text;
    }
  };
}
