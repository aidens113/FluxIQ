import { HandOffRefusalError, type HandOffRefusal } from "../address/index.ts";
import type { HandOffReply, HandOffSend } from "../send/index.ts";
import { handOffSignatureHeader } from "../signature/index.ts";

/** Every node retries automatically: the first attempt plus three retries (user rule, 2026-10-07). */
const HAND_OFF_RETRIES = 3;

/** The waits before each retry, the default when the deps give none. A wait that would pass the deadline is not taken. */
const HAND_OFF_RETRY_WAITS_MS: readonly number[] = [1000, 2000, 4000];

/** The longest delay a timer can count; a turn with longer left is ended by its own signal alone. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** How the sending ended: an answer to read, a refusal, the deadline, the turn stopped, or the endpoint never answering. */
export type HandOffSendResult =
  | { kind: "reply"; reply: HandOffReply }
  | { kind: "refused"; refusal: HandOffRefusal }
  | { kind: "deadline" }
  | { kind: "stopped" }
  | { kind: "unavailable"; note: string };

type SendInput = {
  send: HandOffSend;
  url: string;
  secret: string;
  body: string;
  handOffId: string;
  deadlineAtMs: number;
  signal: AbortSignal;
  now: () => number;
  retryWaitsMs?: readonly number[] | undefined;
};

/** Waits `ms`, or less when `signal` aborts first. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

function headers(input: SendInput): Record<string, string> {
  return {
    "content-type": "application/json",
    "fluxiq-api-version": "1",
    "idempotency-key": input.handOffId,
    "fluxiq-signature": handOffSignatureHeader(input.secret, Math.floor(input.now() / 1000), input.body)
  };
}

/**
 * POSTs the signed hand-off body: the first attempt plus three retries on a 5xx answer or a
 * network failure, each attempt freshly signed, each bounded by the time left before the
 * deadline and stopped with the turn's signal. A refusal (the endpoint guard, a redirect, an
 * oversized answer) is not retried. Every attempt carries the same `Idempotency-Key`.
 */
export async function sendHandOffWithRetries(input: SendInput): Promise<HandOffSendResult> {
  const waits = input.retryWaitsMs ?? HAND_OFF_RETRY_WAITS_MS;
  let note = "The endpoint did not answer.";
  for (let attempt = 0; attempt <= HAND_OFF_RETRIES; attempt += 1) {
    if (input.signal.aborted) return { kind: "stopped" };
    const remaining = input.deadlineAtMs - input.now();
    if (remaining <= 0) return { kind: "deadline" };
    const signal = remaining > MAX_TIMER_DELAY_MS ? input.signal : AbortSignal.any([input.signal, AbortSignal.timeout(remaining)]);
    try {
      const reply = await input.send(input.url, { headers: headers(input), body: input.body, signal });
      if (reply.status < 500) return { kind: "reply", reply };
      note = `The endpoint answered ${reply.status} on every attempt.`;
    } catch (error) {
      if (error instanceof HandOffRefusalError) return { kind: "refused", refusal: error.refusal };
      if (input.signal.aborted) return { kind: "stopped" };
      if (input.now() >= input.deadlineAtMs) return { kind: "deadline" };
      note = `The endpoint could not be reached (${error instanceof Error ? error.message : String(error)}).`;
    }
    if (attempt === HAND_OFF_RETRIES) break;
    const wait = waits[attempt] ?? waits[waits.length - 1] ?? 0;
    if (input.now() + wait >= input.deadlineAtMs) break;
    await pause(wait, input.signal);
  }
  return { kind: "unavailable", note };
}
