// A call only a person can get past, told apart from a provider that is silent (t1100, t1131).
//
// **The failures this closes.** The web panel's replay on 2026-11-28 (fluxiq 0.55.0, Haiku 5.5): after the judge, every
// decision was answered at once with HTTP 400 `invalid_request_error`, "tools.8.custom: For 'object' type,
// 'additionalProperties' must be explicitly set to false". Each was read as silence -- the server-error code with no
// status was taken for a 5xx -- and the chat said "The model service is not answering, so I am waiting 5 seconds" and then
// 10, 20 and 40, asking the identical request again each time, until the person pressed Stop because it was "very unclear
// what was happening". A rejected key was worse: it was read as nothing in particular, so it started a fresh round at
// once, and another, for ever.
//
// **The decision.** A refusal is the provider answering, not silence: the key is not one it takes, it does not know the
// model, or this request is one it will not take. Before anything here sees one, the adapter changes the request where it
// can -- a strict tool the refusal names, or a grammar too large, is demoted and the request sent again
// (`../../models/providers/anthropic/strict-fit/`) -- so what arrives here is one Core could not answer by itself
// (`../../models/failures/kind.ts`, `person`). Asking again would be refused the same way, so it is asked once, what was
// done is kept, and the run waits for the person (`../../../framework/automation-service/service/answer-first/setup/`):
// the cause in plain words, and what to do about it. It is not an ending, so the task is neither failed nor lost: once
// they have put it right it goes on from there.
//
// **Silence is unchanged.** A timeout, an unreachable network, a server error (5xx), a rate limit (429), a 408 and a throw
// nobody named keep their growing waits and their wording (`./backoff.ts`).
//
// **Three that are no refusal wait the same way (t1131 findings 12 and 14).** A provider that said to come back later than
// Core ever sleeps between two asks: sleeping on it would hold the run's host and its place for that long, so the run ends
// its part, says when, and is resumed. And a call that threw the identical thing several times in a row with nothing to
// show it was sent: that is not the service, and the person is told what was thrown. And a call that ran out of time several
// times in a row with no sign of a reply: what it asks for takes longer than it is given, and each ask is paid for.

import { automationStudioLlmProviderFailureKind, automationStudioLlmProviderRefusalWords, automationStudioLlmProviderThrowWords, type AutomationStudioLlmProviderRefusal, type AutomationStudioLlmProviderThrow } from "../../models/failures/index.ts";
import { automationStudioAnswerFirstProviderFailure } from "./provider-failure.ts";

const KEY_REJECTED = "The model provider did not accept the model key, so nothing more was asked of it. Check or replace the key in FluxIQ's settings, then ask again.";
const KEY_UNAVAILABLE = "FluxIQ could not use the model key: it is missing, turned off, or cannot be opened. Add or replace the key in FluxIQ's settings, then ask again.";
const REDIRECTED = "The model provider sent the request on to another address, so it was not followed. Check which model service this uses in FluxIQ's settings, then ask again.";
const MODEL_UNKNOWN = "Check which model this uses in FluxIQ's settings, then ask again.";
const TIMED_OUT = "The model did not finish answering in the time one request is given, several times in a row, so FluxIQ stopped asking it the same way. Everything done so far is kept. Check that the model service is working, give each request longer in FluxIQ's settings, or choose another model, then carry this on.";
const REQUEST_REFUSED = "Asking the same way would be refused the same way, so FluxIQ stopped asking. Choose another model in FluxIQ's settings, or update FluxIQ, then ask again.";

/**
 * What `error` says only a person can get past: `words` finish "The round stopped because ...", and `say` is what the
 * person is told to do, as of `now`. `undefined` for anything else.
 */
export function automationStudioAnswerFirstRefusedRequest(error: unknown, now: number = Date.now()): { words: string; say: string } | undefined {
  const failure = automationStudioAnswerFirstProviderFailure(error);
  if (!failure || automationStudioLlmProviderFailureKind(failure) !== "person") return undefined;
  switch (failure.code) {
    case "llm.provider_auth_failed": return { words: "the model provider rejected the model key", say: KEY_REJECTED };
    case "llm.provider_secret_unavailable": return { words: "the model key could not be used", say: KEY_UNAVAILABLE };
    case "llm.provider_redirect_rejected": return { words: "the model provider redirected the request", say: REDIRECTED };
    case "llm.provider_asked_to_wait": return { words: "the model provider said to come back later", say: askedToWait(failure.refusal?.comeBackAtMs, now) };
    case "llm.provider_threw_the_same": return { words: "asking the model kept failing the same way", say: threwTheSame(failure.thrown) };
    case "llm.provider_timed_out_the_same": return { words: "the model kept running out of time", say: TIMED_OUT };
    default: return { words: wordsOf(failure.refusal, failure.status), say: `${sentence(said(failure.refusal, failure.status))} ${failure.status === 404 ? MODEL_UNKNOWN : REQUEST_REFUSED}` };
  }
}

/** When the provider said to come back, both as how long from now and as a time that reads the same wherever it is read. */
function askedToWait(comeBackAtMs: number | undefined, now: number): string {
  const when = comeBackAtMs === undefined ? "much later" : `in about ${duration(Math.max(0, comeBackAtMs - now))} (after ${new Date(comeBackAtMs).toISOString().slice(0, 16).replace("T", " ")} UTC)`;
  return `The model provider asked to be left alone and said to come back ${when}. Everything done so far is kept, and nothing more is asked of it until you carry this on. Carry it on after that time, or choose another model in FluxIQ's settings first.`;
}

const UNITS: ReadonlyArray<readonly [string, number]> = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000]];

function duration(milliseconds: number): string {
  const [unit, size] = UNITS.find(([, each]) => milliseconds >= each * 2) ?? UNITS.at(-1)!;
  const count = Math.max(1, Math.round(milliseconds / size));
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function threwTheSame(thrown: AutomationStudioLlmProviderThrow | undefined): string {
  const cause = automationStudioLlmProviderThrowWords(thrown);
  return `Asking the model fails the same way every time, before anything seems to reach the model service${cause ? `: ${cause}.` : "."} Everything done so far is kept. Check the model this uses, or the code that calls it, then carry this on.`;
}

function wordsOf(refusal: AutomationStudioLlmProviderRefusal | undefined, status: number | undefined): string {
  return automationStudioLlmProviderRefusalWords(refusal ?? { status }) ?? "the model provider refused the request";
}

/** The same for a person: the provider's own sentence where it gave one, and no type name where it did not. */
function said(refusal: AutomationStudioLlmProviderRefusal | undefined, status: number | undefined): string {
  return automationStudioLlmProviderRefusalWords({ status: refusal?.status ?? status, error: { message: refusal?.error?.message } }) ?? "the model provider refused the request";
}

function sentence(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}
