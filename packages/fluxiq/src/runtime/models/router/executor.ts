// Two-tier failover executor: rotates keys within a provider before switching endpoints, with cooldown wait and HTTP 413 learning.

import type {
  ModelRouterEndpoint,
  ModelRouterEndpointHealth,
  ModelRouterSettings,
  ModelProviderId
} from "@fluxiq/contracts/platform";
import {
  getProviderCatalogEntry,
  resolveProviderCatalogUrl
} from "../catalog/index.ts";
import { executeOpenAiCompatibleCompletion } from "../providers/index.ts";
import type { ProviderCircuitBreakers } from "./breaker.ts";
import { estimateRequestInputTokens, type EndpointHealthTracker } from "./endpoint-health.ts";
import {
  classifyProviderError,
  errorInOkBody,
  maskSecrets,
  ModelRouterProviderError,
  NOT_IN_PLAN_COOLDOWN_MS,
  OUT_OF_CREDITS_COOLDOWN_MS,
  parseCooldownMs
} from "./errors.ts";
import {
  collectCandidateEndpoints,
  isPaidBillingClass,
  planRoute,
  resolveEndpointOverride,
  resolveQuotaUsage
} from "./selector.ts";
import type {
  ModelRouterCompleteRequest,
  ModelRouterCompleteResponse,
  ModelRouterKeyRecord,
  ModelRouterKeyState,
  ModelRouterUsageRecord,
  ModelRouterUsageSnapshot
} from "./types.ts";

const FINAL_ATTEMPT_MIN_TIMEOUT_MS = 45_000;
const MAX_COOLDOWN_WAIT_CYCLES = 2;
const MAX_TOTAL_COOLDOWN_WAIT_MS = 45_000;
const SHORT_RETRY_MAX_MS = 120_000;

export function applyKeyFailureToState(
  prev: ModelRouterKeyState,
  err: ModelRouterProviderError,
  model: string,
  secret: string,
  nowMs: number
): ModelRouterKeyState {
  const next: ModelRouterKeyState = {
    ...prev,
    notInPlanUntil: { ...prev.notInPlanUntil },
    lastError: maskSecrets(err.message, secret ? [secret] : []).slice(0, 300),
    updatedAtMs: nowMs
  };
  if (err.kind === "rate_limited") {
    next.status = "cooling";
    next.coolingUntilMs = nowMs + (err.retryAfterMs ?? parseCooldownMs(null, prev.consecutiveFailures, nowMs));
    next.consecutiveFailures = prev.consecutiveFailures + 1;
  } else if (err.kind === "auth_invalid") {
    next.status = "auth_invalid";
    next.consecutiveFailures = prev.consecutiveFailures + 1;
  } else if (err.kind === "out_of_credits") {
    next.status = "out_of_credits";
    next.outOfCreditsUntilMs = nowMs + OUT_OF_CREDITS_COOLDOWN_MS;
    next.consecutiveFailures = prev.consecutiveFailures + 1;
  } else if (err.kind === "not_in_plan") {
    next.notInPlanUntil[model] = nowMs + (err.retryAfterMs ?? NOT_IN_PLAN_COOLDOWN_MS);
  }
  return next;
}

function estimateCostUsd(
  endpoint: ModelRouterEndpoint,
  inputTokens: number,
  outputTokens: number,
  reportedCostUsd: number | null
): number {
  if (reportedCostUsd !== null && Number.isFinite(reportedCostUsd) && reportedCostUsd >= 0) {
    return reportedCostUsd;
  }
  if (endpoint.freeTier && endpoint.inputUsdPerMillion === undefined && endpoint.outputUsdPerMillion === undefined) {
    return 0;
  }
  const inRate = endpoint.inputUsdPerMillion ?? 0;
  const outRate = endpoint.outputUsdPerMillion ?? 0;
  return (inputTokens * inRate + outputTokens * outRate) / 1_000_000;
}

async function invokeAnthropicEndpoint(input: {
  endpoint: ModelRouterEndpoint;
  key: ModelRouterKeyRecord;
  secret: string;
  request: ModelRouterCompleteRequest;
  fetchImpl: typeof fetch;
  consecutiveFailures: number;
  now: () => number;
}): Promise<Omit<ModelRouterCompleteResponse, "attempts">> {
  const entry = getProviderCatalogEntry(input.endpoint.provider);
  const url = resolveProviderCatalogUrl("{base}/messages", entry, {
    baseUrl: input.key.baseUrl,
    accountId: input.key.accountId
  });
  const systemParts: string[] = [];
  if (input.request.system?.trim()) systemParts.push(input.request.system.trim());
  const messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const msg of input.request.messages) {
    const text = typeof msg.content === "string"
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.filter((p) => p.type === "text").map((p) => p.text).join("\n")
        : "";
    if (msg.role === "system" || msg.role === "developer") {
      if (text) systemParts.push(text);
    } else if (msg.role === "assistant") {
      messages.push({ role: "assistant", content: text });
    } else {
      messages.push({ role: "user", content: text });
    }
  }
  const bodyObj: Record<string, unknown> = {
    model: input.endpoint.model,
    max_tokens: input.request.maxTokens ?? 1024,
    messages,
    ...(systemParts.length > 0 ? { system: systemParts.join("\n\n") } : {}),
    ...(input.request.temperature !== undefined ? { temperature: input.request.temperature } : {})
  };
  const body = JSON.stringify(bodyObj);
  if (input.secret && input.secret.length >= 6 && body.includes(input.secret)) {
    throw new ModelRouterProviderError("policy", "Outbound request contains the configured API key.", { provider: input.endpoint.provider });
  }
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "anthropic-version": entry.extraHeaders["anthropic-version"] ?? "2026-10-21",
    ...(input.key.customHeaders ?? {})
  };
  if (input.secret) headers["x-api-key"] = input.secret;
  const timeoutMs = input.request.timeoutMs ?? 25_000;
  const signal = input.request.signal
    ? AbortSignal.any([input.request.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
  const startedAt = input.now();
  const response = await input.fetchImpl(url, { method: "POST", headers, body, redirect: "manual", signal });
  const rawText = await response.text();
  const latencyMs = Math.max(0, input.now() - startedAt);
  if (!response.ok) {
    throw classifyProviderError(input.endpoint.provider, response.status, rawText, response.headers, input.consecutiveFailures, input.now());
  }
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new ModelRouterProviderError("server", `${input.endpoint.provider} returned invalid JSON`, { provider: input.endpoint.provider, statusCode: response.status });
  }
  const okErr = errorInOkBody(input.endpoint.provider, json, response.headers, input.consecutiveFailures, input.now());
  if (okErr) throw okErr;
  const rec = (json ?? {}) as Record<string, unknown>;
  const blocks = Array.isArray(rec.content) ? rec.content as Array<Record<string, unknown>> : [];
  const text = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => String(b.text)).join("");
  const usage = (rec.usage ?? {}) as Record<string, unknown>;
  const inputTokens = typeof usage.input_tokens === "number" ? Math.trunc(usage.input_tokens) : 0;
  const outputTokens = typeof usage.output_tokens === "number" ? Math.trunc(usage.output_tokens) : 0;
  const cachedInputTokens = typeof usage.cache_read_input_tokens === "number" ? Math.trunc(usage.cache_read_input_tokens) : 0;
  return {
    endpointId: input.endpoint.id,
    provider: input.endpoint.provider,
    model: input.endpoint.model,
    servedModel: typeof rec.model === "string" ? rec.model : input.endpoint.model,
    keyId: input.key.keyId,
    text,
    reasoningText: null,
    toolCalls: [],
    finishReason: typeof rec.stop_reason === "string" ? rec.stop_reason : null,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      cachedInputTokens,
      reasoningTokens: 0,
      estimatedCostUsd: estimateCostUsd(input.endpoint, inputTokens, outputTokens, null)
    },
    latencyMs
  };
}

/** Dispatches one completion request against a single endpoint/key pair and maps errors to `ModelRouterProviderError`. */
export async function invokeProviderEndpoint(input: {
  endpoint: ModelRouterEndpoint;
  key: ModelRouterKeyRecord;
  secret: string;
  request: ModelRouterCompleteRequest;
  fetchImpl: typeof fetch;
  consecutiveFailures: number;
  now: () => number;
}): Promise<Omit<ModelRouterCompleteResponse, "attempts">> {
  const baseEntry = getProviderCatalogEntry(input.endpoint.provider);
  const apiKind = input.key.apiKind ?? baseEntry.apiKind;
  const timeoutMs = input.request.timeoutMs ?? 25_000;
  try {
    if (apiKind === "anthropic") {
      return await invokeAnthropicEndpoint(input);
    }
    const result = await executeOpenAiCompatibleCompletion({
      provider: baseEntry,
      apiKey: input.secret || null,
      baseUrl: input.key.baseUrl,
      accountId: input.key.accountId,
      customHeaders: input.key.customHeaders,
      model: input.endpoint.model,
      messages: input.request.messages,
      system: input.request.system,
      maxTokens: input.request.maxTokens,
      temperature: input.request.temperature,
      stream: input.request.stream,
      tools: input.request.tools,
      toolChoice: input.request.toolChoice,
      responseFormat: input.request.responseFormat,
      reasoningEffort: input.request.reasoningEffort,
      cacheKey: input.request.cacheKey,
      timeoutMs,
      fetchImpl: input.fetchImpl,
      signal: input.request.signal
    });
    if (!result.ok) {
      if (result.status < 400) {
        try {
          const parsedOkErr = errorInOkBody(
            input.endpoint.provider,
            JSON.parse(result.bodyText),
            result.headers,
            input.consecutiveFailures,
            input.now()
          );
          if (parsedOkErr) throw parsedOkErr;
        } catch (err) {
          if (err instanceof ModelRouterProviderError) throw err;
          if (!(err instanceof SyntaxError)) throw err;
        }
      }
      throw classifyProviderError(
        input.endpoint.provider,
        result.status,
        result.bodyText,
        result.headers,
        input.consecutiveFailures,
        input.now()
      );
    }
    const { response } = result;
    if (response.finishReason === "content_filter" && !response.text && response.toolCalls.length === 0) {
      throw new ModelRouterProviderError("policy", `${input.endpoint.provider} withheld the response (content_filter).`, { provider: input.endpoint.provider, statusCode: result.status });
    }
    return {
      endpointId: input.endpoint.id,
      provider: input.endpoint.provider,
      model: input.endpoint.model,
      servedModel: response.servedModel ?? input.endpoint.model,
      keyId: input.key.keyId,
      text: response.text,
      reasoningText: response.reasoningText,
      toolCalls: response.toolCalls,
      finishReason: response.finishReason,
      usage: {
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        totalTokens: response.usage.totalTokens,
        cachedInputTokens: response.usage.cachedInputTokens,
        reasoningTokens: response.usage.reasoningTokens,
        estimatedCostUsd: estimateCostUsd(
          input.endpoint,
          response.usage.inputTokens,
          response.usage.outputTokens,
          response.usage.reportedCostUsd
        )
      },
      latencyMs: result.latencyMs
    };
  } catch (err) {
    if (err instanceof ModelRouterProviderError) throw err;
    if (input.request.signal?.aborted) {
      throw new ModelRouterProviderError("aborted", "Request aborted by caller.", { provider: input.endpoint.provider, cause: err });
    }
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new ModelRouterProviderError("timeout", `${input.endpoint.provider} request timed out after ${timeoutMs}ms`, { provider: input.endpoint.provider, cause: err });
    }
    throw new ModelRouterProviderError(
      "transport",
      maskSecrets(err instanceof Error ? err.message : String(err), input.secret ? [input.secret] : []),
      { provider: input.endpoint.provider, cause: err }
    );
  }
}

function isTransientError(err: ModelRouterProviderError): boolean {
  if (err.kind === "server" || err.kind === "timeout" || err.kind === "transport") return true;
  if (err.kind === "rate_limited") return (err.retryAfterMs ?? 0) <= SHORT_RETRY_MAX_MS;
  if (err.kind === "not_in_plan") return err.retryAfterMs !== undefined && err.retryAfterMs <= SHORT_RETRY_MAX_MS;
  return false;
}

function resolveAttemptTimeoutMs(reqTimeoutMs: number | undefined, settingsTimeoutMs: number, hasMoreFallbacks: boolean): number {
  if (hasMoreFallbacks) return reqTimeoutMs !== undefined ? Math.min(reqTimeoutMs, settingsTimeoutMs) : settingsTimeoutMs;
  return reqTimeoutMs ?? Math.max(settingsTimeoutMs * 2, FINAL_ATTEMPT_MIN_TIMEOUT_MS);
}

function findEarliestCooling(input: {
  settings: ModelRouterSettings;
  keys: readonly ModelRouterKeyRecord[];
  keyStates: ReadonlyMap<string, ModelRouterKeyState>;
  usage: ReadonlyMap<string, ModelRouterUsageSnapshot>;
  breakers: ProviderCircuitBreakers;
  endpointHealth: ReadonlyMap<string, ModelRouterEndpointHealth>;
  estimatedInputTokens: number;
  requestedModel?: string | undefined;
  providerHint?: ModelProviderId | undefined;
  paidPolicyOverride?: ModelRouterSettings["paidPolicy"] | undefined;
  discoveredModels?: ReadonlyMap<string, readonly string[]> | undefined;
  nowMs: number;
}): { endpointId: string; waitMs: number } | null {
  if (!input.settings.enabled) return null;
  const effectivePaidPolicy = input.paidPolicyOverride ?? input.settings.paidPolicy;
  const endpoints = collectCandidateEndpoints(input.settings, input.keys, input.requestedModel, input.providerHint, input.discoveredModels);
  const hasForced = endpoints.some((ep) => resolveEndpointOverride(input.settings.overrides, ep) === "force");
  const byProvider = new Map<ModelProviderId, ModelRouterKeyRecord[]>();
  for (const key of input.keys) {
    const list = byProvider.get(key.provider) ?? [];
    list.push(key);
    byProvider.set(key.provider, list);
  }
  let best: { endpointId: string; waitMs: number } | null = null;
  for (const endpoint of endpoints) {
    const ov = resolveEndpointOverride(input.settings.overrides, endpoint);
    if (ov === "block" || (hasForced && ov !== "force")) continue;
    if (input.breakers.getStatus(endpoint.provider).state === "open") continue;
    const epHealth = input.endpointHealth.get(endpoint.id);
    if (epHealth?.maxInputTokens != null && epHealth.maxInputTokens < input.estimatedInputTokens) continue;
    const epReady = epHealth?.coolingUntilMs != null && epHealth.coolingUntilMs > input.nowMs ? epHealth.coolingUntilMs : input.nowMs;
    const providerKeys = byProvider.get(endpoint.provider) ?? [];
    for (const key of providerKeys) {
      if (!key.enabled) continue;
      const paid = isPaidBillingClass(key.billingClass);
      if (endpoint.freeOnlyByKey && paid) continue;
      if (key.freeOnly && !endpoint.freeTier && key.billingClass !== "local") continue;
      if (effectivePaidPolicy === "never" && paid) continue;
      if (effectivePaidPolicy === "premium" && !paid) continue;
      const state = input.keyStates.get(key.keyId);
      if (state?.status === "auth_invalid") continue;
      if (state?.status === "out_of_credits" && (state.outOfCreditsUntilMs === null || state.outOfCreditsUntilMs > input.nowMs)) continue;
      const effUsage = resolveQuotaUsage(key, providerKeys, input.usage);
      if (key.rpmLimit !== null && (effUsage?.rpmUsed ?? 0) >= key.rpmLimit) continue;
      if (key.rpdLimit !== null && (effUsage?.rpdUsed ?? 0) >= key.rpdLimit) continue;
      const keyCool = state?.coolingUntilMs != null && state.coolingUntilMs > input.nowMs ? state.coolingUntilMs : 0;
      const modelCoolRaw = state?.notInPlanUntil[endpoint.model];
      const modelCool = modelCoolRaw !== undefined && modelCoolRaw > input.nowMs ? modelCoolRaw : 0;
      const readyAt = Math.max(epReady, keyCool, modelCool);
      if (readyAt <= input.nowMs) continue;
      const waitMs = readyAt - input.nowMs;
      if (!best || waitMs < best.waitMs) best = { endpointId: endpoint.id, waitMs };
    }
  }
  return best;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export type ExecuteRoutedCompletionContext = {
  settings: ModelRouterSettings;
  listKeys: () => Promise<ModelRouterKeyRecord[]>;
  getKeyState: (keyId: string) => ModelRouterKeyState;
  listKeyStates: () => ReadonlyMap<string, ModelRouterKeyState>;
  saveKeyState: (state: ModelRouterKeyState) => Promise<void>;
  bumpSelectedSeq: (keyId: string, nowMs: number) => void;
  getUsageMap: (nowMs: number) => ReadonlyMap<string, ModelRouterUsageSnapshot>;
  recordUsage: (entry: ModelRouterUsageRecord) => Promise<void>;
  breakers: ProviderCircuitBreakers;
  endpointHealth: EndpointHealthTracker;
  onHealthUpdate?: ((health: ModelRouterEndpointHealth) => Promise<void>) | undefined;
  stickyByKey: Map<string, string>;
  discoveredModels?: ReadonlyMap<string, readonly string[]> | undefined;
  resolveSecret: (key: ModelRouterKeyRecord) => Promise<string>;
  fetchImpl: typeof fetch;
  now: () => number;
  sleep?: ((ms: number) => Promise<void>) | undefined;
};

export async function executeRoutedCompletion(
  ctx: ExecuteRoutedCompletionContext,
  request: ModelRouterCompleteRequest,
  resolved: {
    requestedModel?: string | undefined;
    providerHint?: ModelProviderId | undefined;
    paidPolicy: ModelRouterSettings["paidPolicy"];
    stickyKey: string;
  }
): Promise<ModelRouterCompleteResponse> {
  const startedAt = ctx.now();
  const sleep = ctx.sleep ?? defaultSleep;
  const estimatedInputTokens = estimateRequestInputTokens(request);
  const maxEndpoints = 1 + ctx.settings.maxEndpointFallbacks;
  let attempts = 0;
  let paidAttempts = 0;
  let lastError: Error | null = null;
  let totalWaitedMs = 0;
  let waitCycles = 0;

  for (;;) {
    const passTs = ctx.now();
    const keys = await ctx.listKeys();
    const keyStates = ctx.listKeyStates();
    const usage = ctx.getUsageMap(passTs);
    const candidates = planRoute({
      settings: ctx.settings,
      keys,
      keyStates,
      usage,
      breakers: ctx.breakers,
      endpointHealth: ctx.endpointHealth.getSnapshotMap(ctx.settings.attemptTimeoutMs, passTs),
      estimatedInputTokens,
      requestedModel: resolved.requestedModel,
      providerHint: resolved.providerHint,
      paidPolicyOverride: resolved.paidPolicy,
      stickyEndpointId: ctx.settings.stickyEndpoints ? ctx.stickyByKey.get(resolved.stickyKey) : undefined,
      discoveredModels: ctx.discoveredModels,
      nowMs: passTs
    });

    let endpointsTried = 0;
    let allErrorsTransient = true;

    for (let candIdx = 0; candIdx < candidates.length; candIdx += 1) {
      const candidate = candidates[candIdx]!;
      if (endpointsTried >= maxEndpoints) break;
      const { endpoint } = candidate;
      if (!ctx.breakers.canAttempt(endpoint.provider)) continue;
      endpointsTried += 1;

      for (let keyIdx = 0; keyIdx < candidate.keys.length; keyIdx += 1) {
        const key = candidate.keys[keyIdx]!;
        const keyIsPaid = isPaidBillingClass(key.billingClass);
        if (keyIsPaid && paidAttempts >= ctx.settings.maxPaidAttempts) continue;

        let secret = "";
        try {
          secret = key.hasSecret ? await ctx.resolveSecret(key) : "";
        } catch (err) {
          allErrorsTransient = false;
          lastError = err instanceof Error ? err : new Error(String(err));
          continue;
        }

        if (keyIsPaid) paidAttempts += 1;
        attempts += 1;
        const prevState = ctx.getKeyState(key.keyId);
        ctx.bumpSelectedSeq(key.keyId, ctx.now());

        const moreKeys = candidate.keys
          .slice(keyIdx + 1)
          .some((k) => !isPaidBillingClass(k.billingClass) || paidAttempts < ctx.settings.maxPaidAttempts);
        const moreEndpoints =
          endpointsTried < maxEndpoints &&
          candidates
            .slice(candIdx + 1)
            .some((c) => c.keys.some((k) => !isPaidBillingClass(k.billingClass) || paidAttempts < ctx.settings.maxPaidAttempts));
        const attemptTimeoutMs = resolveAttemptTimeoutMs(request.timeoutMs, ctx.settings.attemptTimeoutMs, moreKeys || moreEndpoints);

        try {
          const result = await invokeProviderEndpoint({
            endpoint,
            key,
            secret,
            request: { ...request, timeoutMs: attemptTimeoutMs },
            fetchImpl: ctx.fetchImpl,
            consecutiveFailures: prevState.consecutiveFailures,
            now: ctx.now
          });
          const doneTs = ctx.now();
          await ctx.recordUsage({
            keyId: key.keyId,
            provider: endpoint.provider,
            model: endpoint.model,
            tokensIn: result.usage.inputTokens,
            tokensOut: result.usage.outputTokens,
            atMs: doneTs
          });
          await ctx.saveKeyState({
            ...ctx.getKeyState(key.keyId),
            status: "healthy",
            coolingUntilMs: null,
            consecutiveFailures: 0,
            lastError: null,
            lastUsedAtMs: doneTs,
            updatedAtMs: doneTs
          });
          ctx.breakers.recordSuccess(endpoint.provider);
          const healthSnap = ctx.endpointHealth.recordSuccess({
            endpointId: endpoint.id,
            provider: endpoint.provider,
            model: endpoint.model,
            latencyMs: result.latencyMs,
            estimatedInputTokens,
            attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
            atMs: doneTs
          });
          await ctx.onHealthUpdate?.(healthSnap);
          if (ctx.settings.stickyEndpoints) ctx.stickyByKey.set(resolved.stickyKey, endpoint.id);
          return { ...result, attempts };
        } catch (err) {
          if (!(err instanceof ModelRouterProviderError)) throw err;
          lastError = err;
          if (err.kind === "policy" || err.kind === "aborted") throw err;
          if (ctx.stickyByKey.get(resolved.stickyKey) === endpoint.id) ctx.stickyByKey.delete(resolved.stickyKey);
          const failTs = ctx.now();
          const masked = maskSecrets(err.message, secret ? [secret] : []).slice(0, 240);

          if (err.kind === "payload_too_large") {
            endpointsTried = Math.max(0, endpointsTried - 1);
            await ctx.saveKeyState(applyKeyFailureToState(ctx.getKeyState(key.keyId), err, endpoint.model, secret, failTs));
            const snap = ctx.endpointHealth.recordPayloadTooLarge({
              endpointId: endpoint.id,
              provider: endpoint.provider,
              model: endpoint.model,
              estimatedInputTokens,
              errorMessage: masked,
              attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
              atMs: failTs
            });
            await ctx.onHealthUpdate?.(snap);
            break;
          }
          if (!isTransientError(err)) allErrorsTransient = false;
          if (err.kind === "bad_request") {
            await ctx.saveKeyState(applyKeyFailureToState(ctx.getKeyState(key.keyId), err, endpoint.model, secret, failTs));
            const snap = ctx.endpointHealth.recordFailure({
              endpointId: endpoint.id,
              provider: endpoint.provider,
              model: endpoint.model,
              kind: err.kind,
              errorMessage: masked,
              attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
              atMs: failTs
            });
            await ctx.onHealthUpdate?.(snap);
            break;
          }
          if (err.kind === "not_in_plan") {
            await ctx.saveKeyState(applyKeyFailureToState(ctx.getKeyState(key.keyId), err, endpoint.model, secret, failTs));
            if (endpoint.provider === "google" || endpoint.provider === "openrouter") {
              const snap = ctx.endpointHealth.recordFailure({
                endpointId: endpoint.id,
                provider: endpoint.provider,
                model: endpoint.model,
                kind: "rate_limited",
                errorMessage: masked,
                attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
                cooldownMsOverride: err.retryAfterMs ?? 60_000,
                atMs: failTs
              });
              await ctx.onHealthUpdate?.(snap);
              break;
            }
            continue;
          }
          if (err.keyLevelFailure) {
            await ctx.saveKeyState(applyKeyFailureToState(ctx.getKeyState(key.keyId), err, endpoint.model, secret, failTs));
            continue;
          }
          const snap = ctx.endpointHealth.recordFailure({
            endpointId: endpoint.id,
            provider: endpoint.provider,
            model: endpoint.model,
            kind: err.kind,
            errorMessage: masked,
            attemptTimeoutMs: ctx.settings.attemptTimeoutMs,
            atMs: failTs
          });
          await ctx.onHealthUpdate?.(snap);
          const multiModel = endpoint.provider === "google" || endpoint.provider === "openrouter";
          if (err.kind === "transport" || (!multiModel && (err.kind === "server" || err.kind === "timeout"))) {
            ctx.breakers.recordFailure(endpoint.provider);
          }
          break;
        }
      }
    }

    if (allErrorsTransient && waitCycles < MAX_COOLDOWN_WAIT_CYCLES) {
      const waitCheckTs = ctx.now();
      const elapsed = Math.max(0, waitCheckTs - startedAt);
      const remainingTotal = MAX_TOTAL_COOLDOWN_WAIT_MS - totalWaitedMs;
      const reqRemaining = request.timeoutMs !== undefined ? Math.max(0, request.timeoutMs - elapsed - 5_000) : MAX_TOTAL_COOLDOWN_WAIT_MS;
      const budgetMs = Math.min(remainingTotal, reqRemaining);
      if (budgetMs > 0) {
        const nextCool = findEarliestCooling({
          settings: ctx.settings,
          keys,
          keyStates: ctx.listKeyStates(),
          usage: ctx.getUsageMap(waitCheckTs),
          breakers: ctx.breakers,
          endpointHealth: ctx.endpointHealth.getSnapshotMap(ctx.settings.attemptTimeoutMs, waitCheckTs),
          estimatedInputTokens,
          requestedModel: resolved.requestedModel,
          providerHint: resolved.providerHint,
          paidPolicyOverride: resolved.paidPolicy,
          discoveredModels: ctx.discoveredModels,
          nowMs: waitCheckTs
        });
        if (nextCool && nextCool.waitMs > 0 && nextCool.waitMs <= budgetMs) {
          totalWaitedMs += nextCool.waitMs;
          waitCycles += 1;
          await sleep(nextCool.waitMs);
          continue;
        }
      }
    }
    break;
  }

  if (lastError) throw lastError;
  throw new ModelRouterProviderError("rate_limited", "No usable model router keys or endpoints available for this request.", {
    provider: resolved.providerHint ?? "custom"
  });
}
