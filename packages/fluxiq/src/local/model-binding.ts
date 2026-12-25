// Binds a local instance's LLM execution provider: memory-only keyed provider (never written to storage)
// with leak checking before outbound send, a custom `AutomationStudioLlmProvider`, or unbound for 0-call replay.

import { isModelProviderId, type ModelProviderId } from "@fluxiq/contracts/platform";
import type { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import {
  assertAutomationStudioLlmModelBinding,
  automationStudioKeyedProviderResolution,
  automationStudioLlmModelProvider,
  automationStudioLlmProviderDefaultModel,
  getProviderCatalogEntry,
  type AutomationStudioLlmProvider,
  type AutomationStudioLlmProviderResolution,
  type AutomationStudioLlmProviderResolverInput
} from "../runtime/llm/index.ts";
import type { LocalModelConfig } from "./types.ts";

export type LocalModelResolver = (
  input: AutomationStudioLlmProviderResolverInput
) => AutomationStudioLlmProviderResolution | undefined;

/** Validates `model` eagerly and returns the resolver to bind onto `AutomationStudioService`. */
export function prepareLocalModelResolver(model: LocalModelConfig | undefined): LocalModelResolver {
  if (model === undefined) {
    return () => undefined;
  }
  if (typeof model.provider === "string") {
    const providerId: ModelProviderId = model.provider;
    if (!isModelProviderId(providerId)) {
      throw new Error(`Unsupported local model provider ${JSON.stringify(providerId)}.`);
    }
    const entry = getProviderCatalogEntry(providerId);
    const keySource = model.apiKey;
    let staticApiKey: string | undefined;
    if (keySource === undefined) {
      if (entry.keyPolicy === "required") {
        throw new Error(`Local model provider "${providerId}" requires an apiKey.`);
      }
      staticApiKey = "";
    } else if (typeof keySource === "string") {
      if (entry.keyPolicy === "required" && keySource.trim().length === 0) {
        throw new Error("Local model apiKey must be a non-empty string.");
      }
      staticApiKey = keySource.trim();
    } else if (typeof keySource !== "function") {
      throw new Error("Local model apiKey must be a non-empty string or a resolver function.");
    }
    if (model.fetchImpl !== undefined && typeof model.fetchImpl !== "function") {
      throw new Error("Local model fetchImpl must be a function.");
    }
    assertAutomationStudioLlmModelBinding(providerId, model.model);
    const resolveSecret = async (request: { outboundBody: string }): Promise<string> => {
      const resolved = staticApiKey !== undefined
        ? staticApiKey
        : await (keySource as () => string | null | undefined | Promise<string | null | undefined>)();
      const trimmed = typeof resolved === "string" ? resolved.trim() : "";
      if (entry.keyPolicy === "required" && trimmed.length === 0) {
        throw new Error(`Local model apiKey for "${providerId}" is unavailable.`);
      }
      if (trimmed.length > 0 && request.outboundBody.includes(trimmed)) {
        throw new Error("LLM request contains the configured credential.");
      }
      return trimmed;
    };
    const buildResolution = (selectedModel: string): AutomationStudioLlmProviderResolution =>
      automationStudioKeyedProviderResolution({
        model: selectedModel,
        provider: providerId,
        baseUrl: model.baseUrl,
        accountId: model.accountId,
        apiKind: model.apiKind,
        customHeaders: model.customHeaders,
        secretReferenceId: `secret:local-${providerId}-key`,
        resolveSecret,
        ...(model.fetchImpl !== undefined ? { fetchImpl: model.fetchImpl } : {})
      });
    // Validate the initial model resolution eagerly so unsupported models fail before booting runtime state.
    buildResolution(model.model ?? automationStudioLlmProviderDefaultModel(providerId));
    return (input) => {
      const candidate = model.model
        ?? (input.modelId !== undefined && automationStudioLlmModelProvider(input.modelId) === providerId ? input.modelId : undefined)
        ?? automationStudioLlmProviderDefaultModel(providerId);
      assertAutomationStudioLlmModelBinding(providerId, candidate);
      return buildResolution(candidate);
    };
  }
  const custom = (model as { provider: AutomationStudioLlmProvider }).provider;
  if (typeof custom?.runTask !== "function" || typeof custom.metadata?.model !== "string" || !custom.metadata.model.trim()) {
    throw new Error("Local custom model provider must supply metadata.model and runTask().");
  }
  return () => ({ provider: custom });
}

/** Validates and binds `model` onto `runtime.programs.automationStudio`. */
export function bindLocalModel(runtime: FluxIQRuntime, model: LocalModelConfig | undefined): void {
  runtime.programs.automationStudio.bindLlmExecutionProvider(prepareLocalModelResolver(model));
}
