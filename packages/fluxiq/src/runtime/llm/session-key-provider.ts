// The host's provider for model calls made on a person's behalf.
//
// A build, an exploration, a run's diagnosis and repair, and the check of its
// result all reach the model the same way: on the key of the person they are
// made for, released per call for that person's authenticated principal
// (`deepseek/session-key.ts`). Nothing is issued first and nothing is held
// between calls, so nothing can lapse, be revoked, or be refused because the
// Flow changed underneath it -- a Flow that writes itself is the normal case,
// not an integrity failure.
//
// **Use authority is resolved on each call, not fixed for the build.** The
// caller's authenticated principal authorizes each release
// (`createUseAuthorization`); the host's protection key opens the stored key, so
// no held session or unlock step exists. A missing, turned-off or unrecoverable
// key fails with its own plain error, which the host turns into a setup step.
// The key is the Flow's own `llmSecretKeyId` when it names one, read from the
// call's metadata or the host's `flowSecretKeyId` lookup; otherwise the
// caller's own newest DeepSeek key.
//
// **It names no money (t1146).** What it returns sizes one call (its model's
// window, the reply reserve, the silence timeout). A run's money has one
// source, the run's own purse: its budget, held lower only by a Flow's chosen
// limit and the Lab's test ceiling (`../answer-first/attempt-purse/budget-usd.ts`).
// It once handed back the run cost ceiling ($0.25) as the run's total and each
// call's worst case, and the attempt took the lower of that and its budget, so
// a FluxNode run with $5 was cut at $0.25 and wrapped up after one decision.
// Every caller of this setup (a decision, the judge, a repair, a check) spends
// from the purse of the run it serves, which holds each call's worst case
// against what that purse has left (`./build-purse/`).
//
// The provider, window, reply reserve and timeout are Core's model setup for
// one model on one key (`./keyed-provider-resolution.ts`), which a host holding
// a key itself uses as well; this resolver adds only whose key it is.

import type { ModelProviderId } from "@fluxiq/contracts/platform";
import { releaseAutomationStudioSessionProviderKey, type AutomationStudioSessionKeyPorts } from "../models/secrets/index.ts";
import { resolveAutomationStudioLlmDefaultModel, automationStudioLlmModelProvider, automationStudioLlmProviderDefaultModel, assertAutomationStudioLlmModelBinding } from "./models/index.ts";
import type { JsonObject } from "../../core/index.ts";
// Read at module evaluation, so from the leaf that imports no value rather than
// through the barrel, where an import cycle could leave them undefined.
import { AUTOMATION_STUDIO_DEEPSEEK_MAX_CONTEXT_TOKENS } from "../models/limits/index.ts";
import { AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS, type AutomationStudioLlmProvider, type AutomationStudioLlmTokenLimits } from "./harness/index.ts";
import { automationStudioKeyedProviderResolution } from "./keyed-provider-resolution.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS } from "./provider-contract.ts";
import type { AutomationStudioLlmProviderResolution, AutomationStudioLlmProviderResolverInput } from "./resolver-contract.ts";

/** What one call reserves for the model's reply: the harness's own reply reserve, so the two cannot drift. */
const AUTOMATION_STUDIO_SESSION_KEY_REPLY_TOKENS = AUTOMATION_STUDIO_LLM_DEFAULT_REPLY_TOKENS;

/**
 * One call's token limits in a context window of `window` tokens. The reply is
 * reserved out of it, and everything else is the input's: a whole page is
 * sent as it is, and a request over the window is refused with its measured
 * size rather than trimmed (`./context-window.ts`). A run is bounded by its
 * cost, its token budget and its deadline, not by a per-request ceiling.
 */
function automationStudioSessionKeyProviderTokenLimits(window: number): AutomationStudioLlmTokenLimits {
  return Object.freeze({
    maxInputTokens: window - AUTOMATION_STUDIO_SESSION_KEY_REPLY_TOKENS,
    maxOutputTokens: AUTOMATION_STUDIO_SESSION_KEY_REPLY_TOKENS,
    maxTotalTokens: window
  });
}

/**
 * One call's defaults. The token limits are the largest window of any model;
 * a resolved call gets its own model's window (below).
 */
export const AUTOMATION_STUDIO_SESSION_KEY_PROVIDER_DEFAULTS = Object.freeze({
  tokenLimits: automationStudioSessionKeyProviderTokenLimits(AUTOMATION_STUDIO_DEEPSEEK_MAX_CONTEXT_TOKENS),
  timeoutMs: AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS
});

/**
 * A provider resolver for the host: `undefined` when the call is made for
 * nobody (an unattended run takes its key from its standing result-check
 * authorization instead), otherwise a provider on the caller's own key with
 * the call defaults above and no money of its own (header). `flowSecretKeyId` is
 * the host's lookup of a Flow's `llmSecretKeyId`, for calls whose metadata
 * does not carry it.
 */
export function createAutomationStudioSessionKeyProviderResolver(options: {
  /** Secret Keys' own service in the host. Its `createUseAuthorization` is required: ports without it are refused when the resolver is built. */
  ports: AutomationStudioSessionKeyPorts;
  fetchImpl?: typeof fetch;
  /** `false` keeps an evidence decision on its JSON-text transport instead of one native tool call (D12, t1038); a test whose scripted endpoint answers in JSON text says so here. */
  decisionTools?: boolean;
  flowSecretKeyId?: (scope: { projectId: string; flowId: string }) => Promise<string | undefined> | string | undefined;
}): (input: AutomationStudioLlmProviderResolverInput) => AutomationStudioLlmProviderResolution | undefined {
  if (typeof options.ports.createUseAuthorization !== "function") throw new Error("Model key ports must provide createUseAuthorization: a connected client uses the configured key through its authenticated principal, with no unlock step.");
  return (input) => {
    const caller = input.caller;
    if (!caller) return undefined;
    const selectedModel = input.modelId ?? (typeof input.metadata?.llmModel === "string" ? input.metadata.llmModel : undefined);
    // `host` is the persisted legacy choice for an unspecified provider, not a provider id.
    const explicitProvider = input.providerId === "host" ? undefined : input.providerId;
    const metadataProvider = typeof input.metadata?.llmProvider === "string" && input.metadata.llmProvider !== "host" ? input.metadata.llmProvider : undefined;
    const selectedProvider = explicitProvider ?? metadataProvider;
    assertAutomationStudioLlmModelBinding(selectedProvider, selectedModel);
    const providerId = (selectedProvider as ModelProviderId | undefined) ?? automationStudioLlmModelProvider(selectedModel ?? resolveAutomationStudioLlmDefaultModel())!;
    const model = selectedModel ?? automationStudioLlmProviderDefaultModel(providerId);
    // The adapter reports any failed secret resolution as `llm.provider_secret_unavailable`;
    // an unavailable saved key is remembered per request so the call fails with its own error instead.
    const locked = new Map<string, Error>();
    // Core's own setup for this model (`./keyed-provider-resolution.ts`), on the key released per call below.
    const resolution = automationStudioKeyedProviderResolution({
      model,
      provider: providerId,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.decisionTools === undefined ? {} : { decisionTools: options.decisionTools }),
      resolveSecret: async (request) => {
        if (request.projectId !== input.projectId || request.flowId !== input.flowId) throw new Error("LLM request scope mismatch.");
        // Resolved now, for this call, for the caller's authenticated principal.
        const flowKeyId = (await options.flowSecretKeyId?.({ projectId: input.projectId, flowId: input.flowId })) ?? metadataKeyId(input.metadata) ?? input.lentKey?.keyId;
        // A lent key is released as its holder's, for the workspace; the release refuses it without both consents.
        const lent = input.lentKey && flowKeyId === input.lentKey.keyId ? { keyOwnerUserId: input.lentKey.ownerUserId } : {};
        let secret: string;
        try {
          secret = await releaseAutomationStudioSessionProviderKey(options.ports, { userId: caller.actorUserId, sessionId: caller.actorSessionId }, {
            provider: providerId, model,
            ...(flowKeyId ? { flowKeyId } : {}), ...lent
          });
        } catch (error) {
          if (savedKeyUnavailable(error)) locked.set(request.requestId, error);
          throw error;
        }
        locked.delete(request.requestId);
        if (request.outboundBody.includes(secret)) throw new Error("LLM request contains the configured credential.");
        return secret;
      }
    });
    const adapter = resolution.provider;
    const provider: AutomationStudioLlmProvider = {
      ...adapter,
      runTask: async (request, execution) => {
        try {
          return await adapter.runTask(request, execution);
        } catch (error) {
          throw locked.get(request.requestId) ?? error;
        } finally {
          locked.delete(request.requestId);
        }
      }
    };
    return { ...resolution, provider };
  };
}

/** A Flow's `llmSecretKeyId`, when the call's metadata carries one. */
function metadataKeyId(metadata: JsonObject | undefined): string | undefined {
  const keyId = metadata?.llmSecretKeyId;
  return typeof keyId === "string" && keyId.trim() ? keyId.trim() : undefined;
}

/** Keep actionable saved-key failures distinct from authentication failures. */
function savedKeyUnavailable(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  return code === "legacy_recovery_required" || code === "host_protection_unavailable" || code === "ciphertext_invalid";
}
