// The live model: Core's own Anthropic provider, on a key read from the environment at each call.
//
// Under `fluxiq dev` Core takes a model key only from the panel's Secret Keys, and a harness has no
// panel. So the host binds the same provider Core's own key path builds
// (`createAutomationStudioAnthropicProvider`, with the limits `session-key-provider.ts` gives it),
// and answers its one question, "what is the key for this call?", from `CLAUDE_API_KEY` in the
// engine process's environment. The key is read when a call is about to be sent and handed to the
// provider. It is never written, logged, told to the harness or put on a command line, and a
// request whose own body holds it is refused before it is sent.

import {
  AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS,
  AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS,
  AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS,
  AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_USD,
  createAutomationStudioAnthropicProvider
} from "fluxiq/automation";

import { LIVE_DEFAULT_MODEL, LIVE_KEY_NAME } from "./live-guard.mjs";

/**
 * The resolver the host binds in live mode. `wrap` is put around each provider it builds, so the
 * harness counts and watches every call.
 */
export function liveResolver(wrap) {
  return (input) => {
    const named = input.modelId ?? (typeof input.metadata?.llmModel === "string" ? input.metadata.llmModel : undefined);
    const model = named ?? LIVE_DEFAULT_MODEL;
    const limits = AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS[model];
    if (!limits) throw new Error(`A live run takes one of Core's Anthropic models (${Object.keys(AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS).join(", ")}), not "${model}".`);
    const provider = createAutomationStudioAnthropicProvider({
      secretReference: { kind: "secret_reference", id: "secret:any-environment-live-key" },
      model,
      resolveSecret: async (request) => {
        const key = process.env[LIVE_KEY_NAME];
        if (!key) throw new Error(`${LIVE_KEY_NAME} is not set in the engine's environment, so no live model call can be made.`);
        if (typeof request?.outboundBody === "string" && request.outboundBody.includes(key)) throw new Error("The model request holds the key itself, so it was not sent.");
        return key;
      }
    });
    return {
      provider: wrap(provider),
      tokenLimits: {
        maxInputTokens: limits.contextTokens - AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS,
        maxOutputTokens: AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS,
        maxTotalTokens: limits.contextTokens
      },
      timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS,
      maxEstimatedCostUsd: AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_USD,
      maxTotalEstimatedCostUsd: AUTOMATION_STUDIO_LLM_RUN_COST_CEILING_USD
    };
  };
}
