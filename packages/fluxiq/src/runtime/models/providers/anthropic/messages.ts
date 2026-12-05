import type { ModelTransportObservation, ModelTransportObserver } from "../../transport/index.ts";
import { automationStudioAnthropicReplyContainsCredential } from "./credential-screen.ts";
import type { AutomationStudioLlmUsageSummary } from "../../contracts/index.ts";
import { AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS, AutomationStudioLlmProviderError, automationStudioLlmProviderThrowNetwork, automationStudioLlmSignalTimedOut, type AutomationStudioLlmProviderFailureProvenance, type AutomationStudioLlmProviderReplyAccount } from "../../failures/index.ts";
import { readAutomationStudioProviderBoundedResponse, readAutomationStudioProviderRefusal, raceAutomationStudioProviderSignal, automationStudioProviderBalanceExhausted } from "../../transport/index.ts";
import { automationStudioProviderSilenceClock } from "../../silence/index.ts";
import type { AutomationStudioAnthropicModel } from "../../catalog/index.ts";
import { isRecord } from "../../transport/index.ts";
import { automationStudioAnthropicCacheWriteTokens, automationStudioAnthropicMeasuredUsage, automationStudioAnthropicUsage } from "./pricing.ts";
import { readAutomationStudioAnthropicStream } from "./stream.ts";
import { automationStudioAnthropicRefusedForSize } from "./size-refusal.ts";
import { automationStudioLlmProviderRetryHintMs } from "../../retry/index.ts";
import type { JsonObject } from "../../../../core/index.ts";

export const AUTOMATION_STUDIO_ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
export const AUTOMATION_STUDIO_ANTHROPIC_API_VERSION = "2026-10-21";

export type AutomationStudioAnthropicMessageInput<T> = {
  body: string;
  observe?: ModelTransportObserver;
  screenMessage: (value: string) => string;
  model: AutomationStudioAnthropicModel;
  resolveKey(signal: AbortSignal): Promise<string>;
  fetchImpl: typeof fetch;
  maxResponseBytes: number;
  /** How long Anthropic may be silent, from the start and again after each piece it sends, before the call ends. */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Told as the request goes out and at each piece of the reply as it arrives, whatever it holds (`../../contracts/provider.ts`). */
  progress?: (() => void) | undefined;
  requestId?: string;
  taskKind: string;
  stage?: string;
  iteration?: number;
  requestShape?: JsonObject;
  /** A judge's cache path, for the call's step (`../../transport/observation.ts`, t967). */
  continuation?: { used: boolean; reason: string } | undefined;
  /** A chat call asked one rung up, for the call's step (`../../transport/observation.ts`, t973). */
  climb?: { from: string; reason: string } | undefined;
  readAnswer(text: string, usage: AutomationStudioLlmUsageSummary): T;
  /**
   * Where the request's answer is one native tool call (an evidence decision sent as tools, D12): reads that call, in
   * place of `readAnswer`. The reply must hold exactly one `tool_use` block; text beside it is not the answer.
   */
  readToolCall?: ((call: AutomationStudioAnthropicToolCall, usage: AutomationStudioLlmUsageSummary) => T) | undefined;
  /**
   * When true alongside `readToolCall` (a continuing judge whose system message still carries JSON-object instructions),
   * a reply with no tool call whose trimmed text is a complete `{...}` JSON object is validated through `readAnswer`
   * instead of being discarded as `tool_call_missing`. Plain prose still fails as `tool_call_missing`.
   */
  acceptJsonTextFallback?: boolean | undefined;
  /**
   * Handed the reply's content blocks as they arrived, once the reply has passed the credential check and before it is
   * read, so a caller whose reply then cannot be read can answer it in the same conversation (a judge continuing the
   * decider, `./judge-call-answered.ts`, t1065). Reading and every refusal are unchanged.
   */
  replyArrived?: ((content: ReadonlyArray<Record<string, unknown>>) => void) | undefined;
};

/** The one tool call a reply made: the tool's name, its input as parsed JSON, and any preceding assistant text. */
export type AutomationStudioAnthropicToolCall = { name: string; input: unknown; precedingText?: string };

/** Native Messages transport shared by Flow tasks and chat; no key is retained across calls. */
export async function automationStudioAnthropicMessage<T>(input: AutomationStudioAnthropicMessageInput<T>): Promise<{ response: T; usage: AutomationStudioLlmUsageSummary }> {
  if (!Number.isInteger(input.timeoutMs) || input.timeoutMs <= 0 || input.timeoutMs > AUTOMATION_STUDIO_LLM_MAX_TIMEOUT_MS) throw new AutomationStudioLlmProviderError("llm.provider_request_timeout_invalid", "Anthropic request timeout is invalid.");
  const controller = new AbortController();
  let timedOut = false;
  let key = "";
  let paid: AutomationStudioLlmUsageSummary | undefined;
  // How far the call got, for what one that fails is charged (`../../failures/charge.ts`): whether the request went out,
  // whether the provider refused it or began a reply to it, and how much of the model's own output has arrived.
  let sent = false;
  let replying = false;
  let refusing = false;
  let received = 0;
  const parentAbort = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) parentAbort();
  else input.signal?.addEventListener("abort", parentAbort, { once: true });
  const clock = automationStudioProviderSilenceClock(input.timeoutMs, () => {
    timedOut = true;
    controller.abort();
  });
  const heard = (): void => {
    clock.heard();
    input.progress?.();
  };
  let step: ModelTransportObservation | undefined;
  try {
    try { key = await raceAutomationStudioProviderSignal(Promise.resolve().then(() => input.resolveKey(controller.signal)), controller.signal); }
    catch (error) {
      if (controller.signal.aborted) throw signalFailure(input.signal, timedOut);
      throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", error instanceof Error && error.message ? error.message : "The configured Anthropic key could not be released.");
    }
    if (!key || typeof key !== "string" || !key.trim()) throw new AutomationStudioLlmProviderError("llm.provider_secret_unavailable", "The configured Anthropic key could not be released.");
    if (input.body.includes(key)) throw new AutomationStudioLlmProviderError("llm.provider_credential_in_request", "The outbound request contains the configured credential.");
    if (controller.signal.aborted) throw signalFailure(input.signal, timedOut);
    step = input.observe?.({ provider: "anthropic", model: input.model, url: AUTOMATION_STUDIO_ANTHROPIC_MESSAGES_URL, body: input.body, taskKind: input.taskKind, ...(input.taskKind === "panel_command" ? { kind: "chat" } : {}), ...(input.requestId ? { requestId: input.requestId } : {}), ...(input.stage ? { stage: input.stage } : {}), ...(input.iteration ? { iteration: input.iteration } : {}), ...(input.continuation ? { continuation: input.continuation } : {}), ...(input.climb ? { climb: input.climb } : {}) });
    sent = true;
    heard();
    const request = input.fetchImpl(AUTOMATION_STUDIO_ANTHROPIC_MESSAGES_URL, {
      method: "POST", redirect: "manual", signal: controller.signal,
      headers: { authorization: `Bearer ${key}`, "anthropic-version": AUTOMATION_STUDIO_ANTHROPIC_API_VERSION, "content-type": "application/json", accept: "text/event-stream", ...(input.requestId ? { "x-request-id": input.requestId } : {}) }, body: input.body
    });
    let response: Response;
    try { response = await raceAutomationStudioProviderSignal(request, controller.signal); }
    catch (error) {
      if (controller.signal.aborted) void request.then((late) => {
        void late.body?.cancel().catch(/* best-effort: the late reply is discarded */ () => undefined);
      }).catch(/* best-effort: the call has already timed out */ () => undefined);
      throw error;
    }
    heard();
    refusing = !response.ok || response.redirected;
    if (response.redirected || response.status >= 300 && response.status < 400 || response.url && response.url !== AUTOMATION_STUDIO_ANTHROPIC_MESSAGES_URL) {
      void response.body?.cancel().catch(/* best-effort: the redirect has already been refused */ () => undefined);
      throw new AutomationStudioLlmProviderError("llm.provider_redirect_rejected", "Anthropic redirected outside the fixed endpoint.");
    }
    if (!response.ok) {
      // Shared refusal screening drops credentials and locator-shaped text.
      const screened = await readAutomationStudioProviderRefusal({ response, maxResponseBytes: input.maxResponseBytes, request: input.requestShape ?? null, credential: key, screenMessage: input.screenMessage, signal: controller.signal });
      const balance = automationStudioProviderBalanceExhausted(response.status, screened.error);
      const refusal = automationStudioAnthropicReplyContainsCredential(screened, key)
        ? { ...screened, contentType: null, error: null, withheld: [...screened.withheld, "message_credential_shaped"] }
        : screened;
      // A request the model's window cannot hold is the caller's to make smaller, never a server error (t965, run-mwodpw10-3d5748ab 0117): said with the code Core's own size check uses.
      const tooLarge = automationStudioAnthropicRefusedForSize(response.status, refusal.error);
      const code = balance ? "llm.provider_balance_exhausted" : response.status === 401 || response.status === 403 ? "llm.provider_auth_failed" : response.status === 429 ? "llm.provider_rate_limited" : tooLarge ? "llm.provider_input_budget_exceeded" : "llm.provider_http_error";
      // What the API said, screened, goes in the call's step (`response.json`), so the step says why it was refused and
      // not only that it was (t1093: the panel's 400 left `reply: null` and nothing else). Never the raw body.
      // The provider's sentence travels on the refusal record only, never in the failure's message: a message can reach
      // text a model reads (a builder's return, t1093), and a provider fault is nothing a model can act on.
      if (refusal.error) step?.reply(JSON.stringify({ type: "error", error: refusal.error }), response.status);
      throw new AutomationStudioLlmProviderError(code, tooLarge ? "Anthropic refused the request as larger than the model's context window; nothing was trimmed." : "Anthropic refused the request.", !balance && !tooLarge && (response.status === 429 || response.status >= 500), response.status, undefined, undefined, refusal, undefined, undefined, undefined, automationStudioLlmProviderRetryHintMs({ headers: response.headers }, Date.now()));
    }
    let envelope: unknown;
    let raw: Uint8Array;
    const mediaType = response.headers.get("content-type") ?? "";
    if (/^text\/event-stream(?:\s*;|$)/i.test(mediaType)) {
      const streamed = await readAutomationStudioAnthropicStream(response, input.maxResponseBytes, controller.signal, (partial, outputBytes) => {
        // message_start counts the input as it is billed; its output count is provisional, 0 or 1. So until a final delta
        // ends the reply, the call is charged that input and the output that has arrived, measured: a reply that stops
        // part-way was paid for that far, and charging it nothing would let one that always stops be paid for without end.
        replying = true;
        received = outputBytes;
        paid = (typeof partial.stop_reason === "string" ? automationStudioAnthropicUsage(partial.usage, input.model) : automationStudioAnthropicMeasuredUsage({ usage: partial.usage, outputBytes }, input.model)) ?? paid;
      }, heard);
      raw = streamed.raw;
      envelope = streamed.envelope;
    } else if (/^application\/json(?:\s*;|$)/i.test(mediaType)) {
      let begun = false;
      const bytes = await readAutomationStudioProviderBoundedResponse(response, input.maxResponseBytes, controller.signal, (piece) => {
        // Blank pieces before it are not a reply.
        begun ||= piece.some((byte) => byte > 0x20);
        if (begun) heard();
      });
      raw = bytes;
      try { envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
      catch { throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned malformed JSON."); }
    } else throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned an unexpected media type.");
    paid = isRecord(envelope) ? automationStudioAnthropicUsage(envelope.usage, input.model) : undefined;
    if (new TextDecoder().decode(raw).includes(key) || automationStudioAnthropicReplyContainsCredential(envelope, key)) throw new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic response contained the configured credential.");
    if (!isRecord(envelope) || envelope.type !== "message" || envelope.role !== "assistant" || envelope.model !== input.model || !Array.isArray(envelope.content)) throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned an invalid message envelope.");
    if (envelope.stop_reason === "max_tokens" || envelope.stop_reason === "model_context_window_exceeded") throw new AutomationStudioLlmProviderError("llm.provider_output_truncated", "Anthropic stopped before completing its output.");
    if (envelope.stop_reason === "refusal" || isRecord(envelope.stop_details) && envelope.stop_details.type === "refusal") throw new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic refused to produce the requested output.");
    const toolAnswer = input.readToolCall !== undefined;
    const calledTool = envelope.content.some((block) => isRecord(block) && block.type === "tool_use");
    // A tool call's reply stops for the call (`tool_use`); one that stops for its turn made none, and says so below, as
    // does a call made where the answer was text.
    if (envelope.stop_reason !== "end_turn" && !((toolAnswer || calledTool) && envelope.stop_reason === "tool_use")) throw new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic stopped without completing the requested answer.");
    const stopReason = String(envelope.stop_reason);
    const content: string[] = [];
    const calls: Array<Record<string, unknown>> = [];
    for (const block of envelope.content) {
      if (!isRecord(block)) throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned an invalid content block.");
      if (block.type === "text" && typeof block.text === "string") content.push(block.text);
      else if (block.type === "tool_use") calls.push(block);
      else if (block.type !== "thinking" && block.type !== "redacted_thinking") throw new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic returned an unsupported content block.");
    }
    const text = content.join("");
    const unusable = (reason: AutomationStudioLlmProviderReplyAccount["case"], chars: number): AutomationStudioLlmProviderError => {
      step?.reply(raw, response.status);
      return new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic returned an unusable answer.", false, undefined, undefined, undefined, undefined, { case: reason, finishReason: stopReason, contentChars: chars, ...(paid ? { usage: paid } : {}) }, undefined, paid);
    };
    // A tool where text was the answer, or no single offered call where one was: paid, and said which.
    input.replyArrived?.(envelope.content as Array<Record<string, unknown>>);
    const trimmedText = unwrapJsonFence(text.trim());
    const jsonTextFallback = toolAnswer && calls.length === 0 && input.acceptJsonTextFallback === true && trimmedText.startsWith("{") && trimmedText.endsWith("}");
    if (!toolAnswer && calls.length) throw unusable("tool_call_unexpected", text.length);
    if (toolAnswer && calls.length === 0 && !jsonTextFallback) throw unusable("tool_call_missing", text.length);
    if (toolAnswer && calls.length > 1) throw unusable("tool_call_several", text.length);
    const call = calls[0];
    if (call && (call.input_unreadable === true || typeof call.name !== "string")) throw unusable("content_invalid", 0);
    if (!toolAnswer && !text.trim()) step?.reply(raw, response.status);
    if (!toolAnswer && !text.trim()) throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "Anthropic returned no answer.", false, undefined, undefined, undefined, undefined, { case: "content_empty", finishReason: "end_turn", contentChars: 0, ...(paid ? { usage: paid } : {}) }, undefined, paid);
    if (!paid) throw new AutomationStudioLlmProviderError("llm.provider_usage_invalid", "Anthropic returned invalid token usage.");
    // The paid account exists before schema validation can refuse the answer.
    const said = call ? JSON.stringify(call.input ?? null) : text;
    let answer: T;
    try {
      answer = call && input.readToolCall ? input.readToolCall({ name: call.name as string, input: call.input, ...(text.trim() ? { precedingText: text } : {}) }, paid) : input.readAnswer(jsonTextFallback ? trimmedText : text, paid);
    } catch (error) {
      // An answer Core cannot read is the one a person most needs to see, so its raw reply is kept,
      // through the step log's own screen, once it has passed the credential check above. It is
      // never kept where the credential is in the text, however it was encoded in the envelope.
      if (!said.includes(key)) step?.reply(raw, response.status);
      throw error;
    }
    if (automationStudioAnthropicReplyContainsCredential(answer, key)) throw new AutomationStudioLlmProviderError("llm.provider_output_invalid", "Anthropic answer contained the configured credential.");
    // Logging comes last: JSON-text transport can reveal a credential only after its inner answer is decoded.
    step?.reply(raw, response.status);
    step?.succeeded(answer, { ...paid, cacheWriteInputTokens: automationStudioAnthropicCacheWriteTokens(isRecord(envelope) ? envelope.usage : undefined) });
    return { response: answer, usage: paid };
  } catch (error) {
    const failure = controller.signal.aborted ? signalFailure(input.signal, timedOut)
      : error instanceof AutomationStudioLlmProviderError ? error : new AutomationStudioLlmProviderError("llm.provider_network_error", "Anthropic request failed at the network boundary.", true);
    // Sent and not refused: what was measured, where the reply itself said nothing. A connection that was never made sent
    // nothing, and an answer with a status but no reply is the provider refusing before it generated anything.
    const went = sent && automationStudioLlmProviderThrowNetwork(error) !== "never_connected";
    // A refusal whose own body never finished has no status on its failure, and generated nothing either.
    const answered = failure.status !== undefined || failure.code === "llm.provider_redirect_rejected";
    const refused = refusing || !replying && answered;
    const measured = paid ?? (!went || refused && answered ? undefined : automationStudioAnthropicMeasuredUsage({ bodyBytes: refused ? 0 : Buffer.byteLength(input.body, "utf8"), outputBytes: received }, input.model));
    const accounted = withPaid(failure, measured, went ? undefined : NOT_SENT);
    step?.failed(accounted);
    throw accounted;
  } finally {
    clock.stop();
    input.signal?.removeEventListener("abort", parentAbort);
    key = "";
  }
}

export function automationStudioAnthropicPaidFailure(code: "llm.provider_output_invalid" | "llm.provider_malformed_response" | "llm.provider_usage_limit_exceeded", usage: AutomationStudioLlmUsageSummary, reply?: AutomationStudioLlmProviderReplyAccount): AutomationStudioLlmProviderError {
  return withPaid(new AutomationStudioLlmProviderError(code, "Anthropic returned an unusable answer.", false, undefined, undefined, undefined, undefined, reply), usage);
}

/** The failure with what the call cost, and, for a reply of a shape Core could not read, a case where the adapter named none. */
function withPaid(error: AutomationStudioLlmProviderError, paid: AutomationStudioLlmUsageSummary | undefined, provenance?: AutomationStudioLlmProviderFailureProvenance): AutomationStudioLlmProviderError {
  const reply = error.reply ?? (error.code === "llm.provider_malformed_response" ? { case: "envelope_shape" as const, ...(paid ? { usage: paid } : {}) } : undefined);
  if (!paid && !reply && !provenance) return error;
  return new AutomationStudioLlmProviderError(error.code, error.message, error.retryable, error.status, provenance ?? error.provenance, error.responseBody, error.refusal, reply, error.inputSize, paid ?? error.paid, error.retryAfterMs);
}
/** A call that failed before its request went out. */
const NOT_SENT: AutomationStudioLlmProviderFailureProvenance = Object.freeze({ providerInvocation: "not_attempted", providerResponse: "not_received" });

function signalFailure(signal: AbortSignal | undefined, timedOut: boolean): AutomationStudioLlmProviderError {
  const timeout = timedOut || automationStudioLlmSignalTimedOut(signal);
  return new AutomationStudioLlmProviderError(timeout ? "llm.provider_timeout" : "llm.provider_aborted", timeout ? "Anthropic went silent for longer than the request allows." : "Anthropic request was cancelled.", timeout);
}

/** Strips a single optional markdown JSON code fence around a trimmed reply so fenced `{...}` verdicts validate identically to raw ones. */
function unwrapJsonFence(trimmed: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}
