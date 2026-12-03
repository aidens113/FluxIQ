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

import { automationStudioLlmProviderFailureKind, automationStudioLlmProviderRefusalWords, type AutomationStudioLlmProviderRefusal } from "../../models/failures/index.ts";
import { automationStudioAnswerFirstProviderFailure } from "./provider-failure.ts";

const KEY_REJECTED = "The model provider did not accept the model key, so nothing more was asked of it. Check or replace the key in FluxIQ's settings, then ask again.";
const KEY_UNAVAILABLE = "FluxIQ could not use the model key: it is missing, turned off, or cannot be opened. Add or replace the key in FluxIQ's settings, then ask again.";
const REDIRECTED = "The model provider sent the request on to another address, so it was not followed. Check which model service this uses in FluxIQ's settings, then ask again.";
const MODEL_UNKNOWN = "Check which model this uses in FluxIQ's settings, then ask again.";
const REQUEST_REFUSED = "Asking the same way would be refused the same way, so FluxIQ stopped asking. Choose another model in FluxIQ's settings, or update FluxIQ, then ask again.";

/**
 * What `error` says only a person can get past: `words` finish "The round stopped because ...", and `say` is what the
 * person is told to do. `undefined` for anything else.
 */
export function automationStudioAnswerFirstRefusedRequest(error: unknown): { words: string; say: string } | undefined {
  const failure = automationStudioAnswerFirstProviderFailure(error);
  if (!failure || automationStudioLlmProviderFailureKind(failure) !== "person") return undefined;
  switch (failure.code) {
    case "llm.provider_auth_failed": return { words: "the model provider rejected the model key", say: KEY_REJECTED };
    case "llm.provider_secret_unavailable": return { words: "the model key could not be used", say: KEY_UNAVAILABLE };
    case "llm.provider_redirect_rejected": return { words: "the model provider redirected the request", say: REDIRECTED };
    default: return { words: wordsOf(failure.refusal, failure.status), say: `${sentence(said(failure.refusal, failure.status))} ${failure.status === 404 ? MODEL_UNKNOWN : REQUEST_REFUSED}` };
  }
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
