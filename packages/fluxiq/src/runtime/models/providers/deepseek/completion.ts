import { automationStudioLlmProviderRetryHintMs } from "../../retry/index.ts";
import { sendDeepSeekRequest } from "./send.ts";
import type { AutomationStudioLlmUsageSummary, ModelRequestShape } from "../../contracts/index.ts";
import { AutomationStudioLlmProviderError, automationStudioLlmProviderErrorAccountedFor, automationStudioLlmProviderThrowNetwork, automationStudioLlmSignalTimedOut } from "../../failures/index.ts";
import { AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST, estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../limits/index.ts";
import type { AutomationStudioDeepSeekModel } from "../../catalog/index.ts";
import { readAutomationStudioProviderBoundedResponse as readAutomationStudioDeepSeekBoundedResponse, readAutomationStudioProviderRefusal as readAutomationStudioDeepSeekRefusal, automationStudioProviderRefusalText as automationStudioDeepSeekRefusalText, automationStudioProviderBalanceExhausted as automationStudioDeepSeekBalanceExhausted, type ModelTransportObservation, type ModelTransportObserver } from "../../transport/index.ts";
import { automationStudioProviderSilenceClock } from "../../silence/index.ts";
import { estimateAutomationStudioDeepSeekCostUsd } from "./pricing.ts";
import { automationStudioDeepSeekMalformedReply } from "./response-envelope.ts";
import { readAutomationStudioDeepSeekStream } from "./stream.ts";
import { AUTOMATION_STUDIO_DEEPSEEK_CHAT_COMPLETIONS_URL } from "./endpoints.ts";

export type DeepSeekCompletionInput<Response> = {
  body: string;
  model: AutomationStudioDeepSeekModel;
  fetchImpl: typeof fetch;
  maxResponseBytes: number;
  /** How long DeepSeek may be silent, from the start and again after each piece of its reply, before the call ends. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Told as the request goes out and at each piece of the reply from its beginning (`../../contracts/provider.ts`). */
  progress?: (() => void) | undefined;
  requestId: string;
  idempotencyKey: string;
  taskKind: string;
  stage?: string;
  iteration?: number;
  now: () => number;
  resolveKey(signal: AbortSignal): Promise<string>;
  requestShape(): ModelRequestShape;
  screenMessage(value: string): string;
  observe?: ModelTransportObserver;
  readEnvelope(value: unknown, sentAtMs: number): { response: Response; usage: AutomationStudioLlmUsageSummary };
};

/**
 * Prepared-request HTTP execution; task schemas, prompts and response semantics are supplied by its caller. The body asks for a
 * streamed reply, so a long one shows that it is on its way and is read to its end; a whole JSON one is read the same way.
 */
export async function automationStudioDeepSeekCompletion<Response>(input: DeepSeekCompletionInput<Response>): Promise<{ response: Response; usage: AutomationStudioLlmUsageSummary }> {
  const body = input.body;
  const controller = new AbortController();
  let timedOut = false;
  let secret = "";
  const abortFromParent = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) abortFromParent();
  else input.signal?.addEventListener("abort", abortFromParent, { once: true });
  const clock = automationStudioProviderSilenceClock(input.timeoutMs, () => {
    timedOut = true;
    controller.abort();
  });
  const heard = (): void => {
    clock.heard();
    input.progress?.();
  };
  // The step log's record of this exchange (`../step-log/`): opened just before the
  // request is sent, never handed the credential or a header. Undefined when off.
  let step: ModelTransportObservation | undefined;
  // How far the call got, for what one that fails is charged (`../../failures/charge.ts`): when the request went out,
  // whether the provider refused it before generating, and how much of a reply had arrived. Blank pieces are not a
  // reply: the endpoint sends them while the request is queued.
  let sentAt: number | undefined;
  let refused = false;
  let received = 0;
  try {
    try {
      secret = await waitForAbortable(input.resolveKey(controller.signal), controller.signal);
    } catch {
      if (timedOut) throw new AutomationStudioLlmProviderError("llm.provider_timeout", "DeepSeek secret resolution exceeded the request timeout.", true);
      if (input.signal?.aborted) throw parentSignalFailure(input.signal);
      throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", "The configured DeepSeek secret could not be resolved.");
    }
    if (typeof secret !== "string" || !secret.trim()) throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", "The configured DeepSeek secret could not be resolved.");
    if (body.includes(secret)) throw new AutomationStudioLlmProviderError("llm.provider_credential_in_request", "The outbound request contains the configured credential.");
    // `price` lets the step log price a failed call from the reply's own usage,
    // as the panel's chat call does, where no refusal carried a cost.
    const model = input.model;
    // When the call is sent: what it is billed at, peak or off-peak (`./pricing.ts`, t254).
    const sentAtMs = input.now();
    step = input.observe?.({
      provider: "deepseek", model, url: AUTOMATION_STUDIO_DEEPSEEK_CHAT_COMPLETIONS_URL, body, taskKind: input.taskKind, requestId: input.requestId, stage: input.stage, iteration: input.iteration,
      price: (usage) => estimateAutomationStudioDeepSeekCostUsd(usage.inputTokens, usage.outputTokens, usage.cacheHitInputTokens, model, sentAtMs)
    });
    sentAt = sentAtMs;
    heard();
    const response = await sendDeepSeekRequest(input.fetchImpl, body, secret, controller.signal, {
      redirect: "manual", raceSignal: false, classifyFailure: false,
      headers: { accept: "text/event-stream, application/json", "x-request-id": input.requestId, "idempotency-key": input.idempotencyKey }
    });
    heard();
    const mediaType = response.headers.get("content-type") ?? "";
    const streamed = EVENT_STREAM.test(mediaType);
    // A reply the call never reads for itself is read for the step log from a copy.
    if (step && (!response.ok || !streamed && !JSON_BODY.test(mediaType))) await stepLogReply(step, response, input.maxResponseBytes, controller.signal);
    refused = !response.ok || response.redirected;
    if (response.redirected || (response.status >= 300 && response.status < 400) || (response.url && response.url !== AUTOMATION_STUDIO_DEEPSEEK_CHAT_COMPLETIONS_URL)) {
      refused = true;
      throw new AutomationStudioLlmProviderError("llm.provider_redirect_rejected", "DeepSeek redirected outside the fixed provider endpoint.");
    }
    // The refusal body is read under the same signal: a 4xx/5xx DeepSeek starts
    // and never finishes ends with the call's deadline too (t617).
    if (!response.ok) throw await deepSeekRefusalFailure(response, input, secret, controller.signal);
    if (!streamed && !JSON_BODY.test(mediaType)) {
      throw automationStudioDeepSeekMalformedReply({ case: "media_type" }, "DeepSeek returned a non-JSON media type.");
    }
    // Read under the call's own signal: a reply DeepSeek starts and then goes
    // silent on ends with the call's clock, not when Node's fetch lets go of the
    // body (t613).
    let envelope: unknown;
    if (streamed) {
      envelope = await readAutomationStudioDeepSeekStream(response, input.maxResponseBytes, controller.signal, { heard, received: (outputBytes) => { received = outputBytes; } });
      // Its frames are many times its size: the step keeps the reply they made.
      step?.reply(JSON.stringify(envelope), response.status);
    } else {
      const bytes = await readAutomationStudioDeepSeekBoundedResponse(response, input.maxResponseBytes, controller.signal, (piece) => {
        received += piece.reduce((count, byte) => count + (byte > 0x20 ? 1 : 0), 0);
        if (received > 0) heard();
      });
      step?.reply(bytes, response.status);
      try {
        envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
      } catch {
        throw automationStudioDeepSeekMalformedReply({ case: "envelope_not_json" }, "DeepSeek returned malformed JSON.");
      }
    }
    const parsed = input.readEnvelope(envelope, sentAtMs);
    step?.succeeded(parsed.response, parsed.usage);
    return parsed;
  } catch (error) {
    // The body read's own timeout (`./signal-race.ts`) is renamed for whichever
    // deadline actually ended the call: this request's, or the caller's.
    const endedBySignal = error instanceof AutomationStudioLlmProviderError && error.code === "llm.provider_timeout" && controller.signal.aborted;
    const failure = error instanceof AutomationStudioLlmProviderError && !endedBySignal
      ? error
      : timedOut
        ? new AutomationStudioLlmProviderError("llm.provider_timeout", "DeepSeek went silent for longer than the request allows.", true)
        : input.signal?.aborted
          ? parentSignalFailure(input.signal)
          : new AutomationStudioLlmProviderError("llm.provider_network_error", "The DeepSeek request failed at the network boundary.", true);
    const went = sentAt !== undefined && automationStudioLlmProviderThrowNetwork(error) !== "never_connected";
    const accounted = automationStudioLlmProviderErrorAccountedFor(failure, {
      paid: !went || failure.reply?.usage ? undefined : !refused ? measuredUsage(Buffer.byteLength(body, "utf8"), received, input.model, sentAt!) : failure.status === undefined && failure.code !== "llm.provider_redirect_rejected" ? NOTHING_GENERATED : undefined,
      provenance: went ? undefined : { providerInvocation: "not_attempted", providerResponse: "not_received" }
    });
    step?.failed(accounted);
    throw accounted;
  } finally {
    clock.stop();
    input.signal?.removeEventListener("abort", abortFromParent);
    secret = "";
  }
}

const EVENT_STREAM = /^text\/event-stream(?:\s*;|$)/i;
const JSON_BODY = /^application\/json(?:\s*;|$)/i;

/** A refusal whose own body never finished: the provider answered that it would not, so it generated nothing. */
const NOTHING_GENERATED: AutomationStudioLlmUsageSummary = Object.freeze({ inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 });

/**
 * What a call that failed part-way is measured at: its body as Core measures it, all uncached, at the rate in force when it
 * was sent, and the reply that had arrived.
 */
function measuredUsage(bodyBytes: number, receivedBytes: number, model: AutomationStudioDeepSeekModel, sentAtMs: number): AutomationStudioLlmUsageSummary {
  const inputTokens = Math.min(estimateAutomationStudioLlmTokensFromUtf8Bytes(bodyBytes), AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST);
  const outputTokens = Math.min(estimateAutomationStudioLlmTokensFromUtf8Bytes(receivedBytes), AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST - inputTokens);
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, estimatedCostUsd: estimateAutomationStudioDeepSeekCostUsd(inputTokens, outputTokens, 0, model, sentAtMs) };
}

async function deepSeekRefusalFailure(
  response: Response,
  input: { requestShape: () => ModelRequestShape; maxResponseBytes: number; screenMessage: (value: string) => string },
  credential: string,
  signal: AbortSignal
): Promise<AutomationStudioLlmProviderError> {
  const refusal = await readAutomationStudioDeepSeekRefusal({
    response,
    maxResponseBytes: input.maxResponseBytes,
    request: input.requestShape(),
    screenMessage: input.screenMessage,
    credential,
    signal
  });
  const said = automationStudioDeepSeekRefusalText(refusal);
  // How long the provider asked to be left alone, where it said (`../../retry/hint.ts`).
  const retryAfterMs = automationStudioLlmProviderRetryHintMs({ headers: response.headers }, Date.now());
  // Before the status checks: an empty account is its own code under any status (`./balance-exhausted.ts`).
  if (automationStudioDeepSeekBalanceExhausted(response.status, refusal.error)) {
    return new AutomationStudioLlmProviderError("llm.provider_balance_exhausted", "DeepSeek refused the request: the account's balance is exhausted.", false, response.status, undefined, said);
  }
  if (response.status === 401 || response.status === 403) {
    return new AutomationStudioLlmProviderError("llm.provider_auth_failed", "DeepSeek rejected the configured credential.", false, response.status, undefined, said);
  }
  if (response.status === 429) {
    return new AutomationStudioLlmProviderError("llm.provider_rate_limited", "DeepSeek rate limited the request.", true, response.status, undefined, said, undefined, undefined, undefined, undefined, retryAfterMs);
  }
  return new AutomationStudioLlmProviderError("llm.provider_http_error", "DeepSeek returned an unsuccessful HTTP status.", response.status >= 500, response.status, undefined, said, undefined, undefined, undefined, undefined, retryAfterMs);
}

async function stepLogReply(step: ModelTransportObservation, response: Response, maxResponseBytes: number, signal: AbortSignal): Promise<void> {
  try {
    step.reply(await readAutomationStudioDeepSeekBoundedResponse(response.clone(), maxResponseBytes, signal), response.status);
  } catch {
    /* best-effort: an unread copy only leaves response.json absent */
  }
}

function parentSignalFailure(signal: AbortSignal): AutomationStudioLlmProviderError {
  return automationStudioLlmSignalTimedOut(signal)
    ? new AutomationStudioLlmProviderError("llm.provider_timeout", "The DeepSeek request exceeded its authorized execution deadline.", true)
    : new AutomationStudioLlmProviderError("llm.provider_aborted", "The DeepSeek request was cancelled.");
}

function waitForAbortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
